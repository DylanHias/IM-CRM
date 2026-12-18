'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { MentionEditor } from '@/components/mentions/MentionEditor';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DatePicker } from '@/components/ui/DatePicker';
import { DateTimePicker } from '@/components/ui/DateTimePicker';
import { ActivityTypePicker } from '@/components/activities/ActivityTypePicker';
import { useActivities } from '@/hooks/useActivities';
import { useSettingsStore } from '@/store/settingsStore';
import { convertDescription, modeForType } from '@/lib/mentions/descriptionFormat';
import { htmlIsEmpty } from '@/lib/utils/htmlUtils';
import { todayISO, nowDatetimeLocal, addHoursLocal } from '@/lib/utils/dateUtils';
import { CheckCircle2, Loader2, AlertCircle } from 'lucide-react';
import type { Contact, ActivityStatus } from '@/types/entities';

const ACTIVITY_STATUS_FROM_DEFAULT = (d: 'open' | 'completed'): ActivityStatus => d;

interface ActivityFormProps {
  customerId: string;
  customerName: string;
  contacts: Contact[];
}

const ACTIVITY_STATUSES = [
  { value: 'open', label: 'Open' },
  { value: 'completed', label: 'Completed' },
  { value: 'rejected', label: 'Cancelled' },
] as const;

export function ActivityForm({ customerId, customerName, contacts }: ActivityFormProps) {
  const router = useRouter();
  const { createActivity } = useActivities(customerId);
  const defaultActivityType = useSettingsStore((s) => s.defaultActivityType);
  const defaultActivityStatus = useSettingsStore((s) => s.defaultActivityStatus);
  const defaultCallDirection = useSettingsStore((s) => s.defaultCallDirection);
  const defaultAppointmentDurationHours = useSettingsStore((s) => s.defaultAppointmentDurationHours);

  // null = user hasn't touched the type yet, so we derive from settings
  const [typeOverride, setTypeOverride] = useState<'meeting' | 'visit' | 'call' | 'note' | null>(null);
  const type = typeOverride ?? defaultActivityType;

  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const mode = modeForType(type);
  const isCall = mode === 'plain';
  const isAppointmentType = type === 'meeting' || type === 'visit';
  const [startTime, setStartTime] = useState(nowDatetimeLocal);
  const [occurredAt, setOccurredAt] = useState(() => addHoursLocal(nowDatetimeLocal(), defaultAppointmentDurationHours));
  const [activityStatus, setActivityStatus] = useState<ActivityStatus>(ACTIVITY_STATUS_FROM_DEFAULT(defaultActivityStatus));
  const [direction, setDirection] = useState<'outgoing' | 'incoming'>(defaultCallDirection);
  const [contactId, setContactId] = useState<string>('none');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showErrors, setShowErrors] = useState(false);

  const handleStartTimeChange = (newStart: string) => {
    setStartTime(newStart);
    if (new Date(newStart) >= new Date(occurredAt)) {
      setOccurredAt(addHoursLocal(newStart, defaultAppointmentDurationHours));
    }
  };

  const handleEndTimeChange = (newEnd: string) => {
    if (new Date(newEnd) < new Date(startTime)) return;
    setOccurredAt(newEnd);
  };

  useEffect(() => {
    if (!success) return;
    const timer = setTimeout(() => router.back(), 1200);
    return () => clearTimeout(timer);
  }, [success, router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subject.trim()) {
      setShowErrors(true);
      return;
    }

    if (isAppointmentType && new Date(startTime) > new Date(occurredAt)) {
      setError('Start time must be before or equal to end time.');
      return;
    }

    setIsSubmitting(true);
    setError(null);
    try {
      await createActivity({
        customerId,
        contactId: contactId === 'none' ? null : contactId,
        type,
        subject: subject.trim(),
        description: isCall ? description.trim() || null : htmlIsEmpty(description) ? null : description,
        occurredAt: new Date(occurredAt).toISOString(),
        startTime: isAppointmentType ? new Date(startTime).toISOString() : null,
        activityStatus: type === 'note' ? 'completed' : activityStatus,
        direction: type === 'call' ? direction : null,
      });
      setSuccess(true);
    } catch (err) {
      console.error('[activity] Failed to create:', err);
      setError(err instanceof Error ? err.message : typeof err === 'string' ? err : JSON.stringify(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  if (success) {
    return (
      <div className="flex flex-col items-center justify-center py-16 gap-3">
        <CheckCircle2 size={40} className="text-success" />
        <p className="text-foreground font-medium">Activity logged successfully!</p>
        <p className="text-sm text-muted-foreground">Redirecting back...</p>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="grid grid-cols-2 gap-x-5 gap-y-4">
      {error && (
        <div className="col-span-2 flex items-start gap-2 rounded-lg bg-destructive/10 border border-destructive/20 p-3 text-sm text-destructive">
          <AlertCircle size={16} className="mt-0.5 shrink-0" />
          {error}
        </div>
      )}
      <div className="space-y-1">
        <Label>Customer</Label>
        <div className="h-10 px-3 flex items-center bg-muted rounded-md text-sm text-muted-foreground">
          {customerName}
        </div>
      </div>

      <div className="space-y-1">
        <Label>Activity Type *</Label>
        <ActivityTypePicker value={type} onChange={(newType) => {
          setTypeOverride(newType);
          setDescription((d) => convertDescription(d, mode, modeForType(newType)));
          const wasAppointment = type === 'meeting' || type === 'visit';
          const isNowAppointment = newType === 'meeting' || newType === 'visit';
          if (wasAppointment !== isNowAppointment) {
            const now = nowDatetimeLocal();
            setStartTime(now);
            setOccurredAt(isNowAppointment ? addHoursLocal(now, defaultAppointmentDurationHours) : todayISO());
          }
        }} />
      </div>

      {type === 'call' && (
        <div className="space-y-1">
          <Label>Direction</Label>
          <Select value={direction} onValueChange={(v) => setDirection(v as 'outgoing' | 'incoming')}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="outgoing">Outgoing</SelectItem>
              <SelectItem value="incoming">Incoming</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}

      <div className="col-span-2 space-y-1">
        <Label htmlFor="subject" className={showErrors && !subject.trim() ? 'text-rose-600' : ''}>Subject *</Label>
        <Input
          id="subject"
          placeholder={type === 'note' ? 'Note title...' : 'Meeting / call subject...'}
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          required
          className={showErrors && !subject.trim() ? '!border-rose-500 focus-visible:!ring-rose-500' : ''}
        />
      </div>

      <div className="col-span-2 space-y-1">
        <Label id="description-label" onClick={() => document.getElementById('description')?.focus()}>Description</Label>
        <MentionEditor
          key={mode}
          mode={mode}
          id="description"
          aria-labelledby="description-label"
          placeholder="What was discussed? Key outcomes, next steps..."
          value={description}
          onChange={setDescription}
          className="h-[160px]"
          // leaves room for the toolbar inside the fixed frame
          editorClassName={isCall ? undefined : 'min-h-[120px]'}
        />
      </div>

      {isAppointmentType ? (
        <>
          <div className="col-span-2 space-y-1">
            <Label htmlFor="startTime">Start *</Label>
            <DateTimePicker value={startTime} onChange={handleStartTimeChange} />
          </div>
          <div className="col-span-2 space-y-1">
            <Label htmlFor="occurredAt">End *</Label>
            <DateTimePicker value={occurredAt} onChange={handleEndTimeChange} minValue={startTime} />
          </div>
        </>
      ) : (
        <div className="space-y-1">
          <Label htmlFor="occurredAt">Date *</Label>
          <DatePicker
            id="occurredAt"
            value={occurredAt}
            onChange={setOccurredAt}
            maxDate={new Date()}
          />
        </div>
      )}

      {type !== 'note' && (
        <div className="space-y-1">
          <Label>Status</Label>
          <Select value={activityStatus} onValueChange={(v) => setActivityStatus(v as ActivityStatus)}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ACTIVITY_STATUSES.map((s) => (
                <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      <div className="space-y-1">
        <Label>Contact (optional)</Label>
        <Select value={contactId} onValueChange={setContactId}>
          <SelectTrigger>
            <SelectValue placeholder="Select contact" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">No specific contact</SelectItem>
            {contacts.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.firstName} {c.lastName}
                {c.jobTitle ? ` — ${c.jobTitle}` : ''}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="col-span-2 flex gap-3 pt-2">
        <Button type="button" variant="outline" onClick={() => router.back()} className="flex-1">
          Cancel
        </Button>
        <Button type="submit" disabled={isSubmitting} className="flex-1">
          {isSubmitting ? (
            <>
              <Loader2 size={15} className="animate-spin mr-2" />
              Saving...
            </>
          ) : (
            'Log Activity'
          )}
        </Button>
      </div>
    </form>
  );
}
