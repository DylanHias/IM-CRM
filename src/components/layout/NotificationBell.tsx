'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Bell, Check, User, X } from 'lucide-react';
import { MentionAvatar } from '@/components/mentions/MentionPill';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useColleagues } from '@/hooks/useColleagues';
import { emitDataEvent } from '@/lib/dataEvents';
import { queryNotificationRecord, type AppNotification } from '@/lib/db/queries/notifications';
import { notify } from '@/lib/notify';
import { cn } from '@/lib/utils';
import { formatRelative } from '@/lib/utils/dateUtils';
import { useActivityStore } from '@/store/activityStore';
import { useNotificationStore } from '@/store/notificationStore';
import { useOpportunityListStore } from '@/store/opportunityListStore';

interface NotificationRowsProps {
  items: AppNotification[];
  onOpen: (notification: AppNotification) => void;
  onMarkRead: (id: string) => void;
  onRemove: (id: string) => void;
}

const ROW_ACTION = 'size-7 justify-center p-0 text-muted-foreground';

function NotificationRows({ items, onOpen, onMarkRead, onRemove }: NotificationRowsProps) {
  const { colleagues } = useColleagues();
  return items.map((n) => (
    <div
      key={n.id}
      role="group"
      aria-label={n.title}
      className={cn('flex items-start gap-0.5 rounded-sm', !n.readAt && 'bg-primary/10')}
    >
      <DropdownMenuItem onSelect={() => onOpen(n)} className="min-w-0 flex-1 items-start gap-2.5">
        {n.authorName ? (
          <MentionAvatar
            name={n.authorName}
            color={colleagues.find((c) => c.id === n.authorId)?.color}
            className="h-7 w-7 text-[10px]"
          />
        ) : (
          <Avatar aria-hidden className="h-7 w-7">
            <AvatarFallback>
              <User />
            </AvatarFallback>
          </Avatar>
        )}
        <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)] gap-0.5">
          <p className="break-words text-[13px] leading-snug">
            {n.authorName ? (
              <>
                <strong className="font-semibold">{n.authorName}</strong> tagged you on {n.title}
              </>
            ) : (
              `You were tagged on ${n.title}`
            )}
          </p>
          {n.snippet && <p className="truncate text-xs text-muted-foreground">{n.snippet}</p>}
          <p className="text-[11px] text-muted-foreground">{formatRelative(n.createdAt)}</p>
        </div>
        {!n.readAt && (
          <span className="mt-1.5 size-2 shrink-0 rounded-full bg-primary">
            <span className="sr-only">Unread</span>
          </span>
        )}
      </DropdownMenuItem>
      {/* separate menu items, so the arrow keys reach them too; preventDefault keeps the menu open */}
      <div className="flex shrink-0 py-1 pr-1">
        {!n.readAt && (
          <DropdownMenuItem
            aria-label={`Mark as read: ${n.title}`}
            title="Mark as read"
            onSelect={(e) => {
              e.preventDefault();
              onMarkRead(n.id);
            }}
            className={ROW_ACTION}
          >
            <Check />
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          aria-label={`Remove: ${n.title}`}
          title="Remove"
          onSelect={(e) => {
            e.preventDefault();
            onRemove(n.id);
          }}
          className={ROW_ACTION}
        >
          <X />
        </DropdownMenuItem>
      </div>
    </div>
  ));
}

export function NotificationBell() {
  const router = useRouter();
  const items = useNotificationStore((s) => s.items);
  const unread = useNotificationStore((s) => s.unread);
  const load = useNotificationStore((s) => s.load);
  const markRead = useNotificationStore((s) => s.markRead);
  const markAllRead = useNotificationStore((s) => s.markAllRead);
  const remove = useNotificationStore((s) => s.remove);

  useEffect(() => {
    load();
  }, [load]);

  const open = async (n: AppNotification) => {
    void markRead(n.id);
    try {
      const record = await queryNotificationRecord(n.entityType, n.entityId);
      if (!record?.customerId) {
        notify('This item no longer exists', { critical: true }); // answers a click, so never muted
        return;
      }
      // The record may have arrived with a sync after the target page loaded its data, so make it load again.
      if (n.entityType === 'activity') {
        useActivityStore.getState().clearForCustomer();
        router.push(`/customers?id=${record.customerId}&tab=activities&activity=${n.entityId}`);
      } else {
        emitDataEvent('opportunity', 'updated', record.customerId);
        useOpportunityListStore.getState().setSelectedId(n.entityId);
        router.push('/opportunities');
      }
    } catch (err) {
      console.error('[mention] Failed to open the tagged record:', err);
      notify('Could not open this item', { severity: 'error' });
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
          className="relative grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-chrome-hover hover:text-foreground data-[state=open]:bg-chrome-hover"
        >
          <Bell size={14} />
          {unread > 0 && (
            <span className="absolute right-0 top-0 grid h-3.5 min-w-3.5 place-items-center rounded-full bg-primary px-1 text-[9px] font-semibold leading-none text-primary-foreground">
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </button>
      </DropdownMenuTrigger>
      {/* the offset keeps the menu clear of the title bar, whose drag area would swallow clicks */}
      <DropdownMenuContent
        align="end"
        sideOffset={8}
        className="flex w-[380px] flex-col overflow-hidden rounded-lg border-border-strong p-0 shadow-2xl dark:bg-muted"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-border-strong bg-chrome p-1">
          <DropdownMenuLabel>Notifications</DropdownMenuLabel>
          <DropdownMenuItem
            disabled={unread === 0}
            onSelect={(e) => {
              e.preventDefault(); // keeps the menu open
              void markAllRead();
            }}
            className="text-xs text-muted-foreground"
          >
            Mark all read
          </DropdownMenuItem>
        </div>
        {items.length === 0 ? (
          <p className="px-2 py-6 text-center text-[13px] text-muted-foreground">No mentions yet</p>
        ) : (
          <div className="grid max-h-[400px] min-h-0 grid-cols-[minmax(0,1fr)] gap-0.5 overflow-y-auto p-1">
            <NotificationRows
              items={items}
              onOpen={open}
              onMarkRead={(id) => void markRead(id)}
              onRemove={(id) => void remove(id)}
            />
          </div>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
