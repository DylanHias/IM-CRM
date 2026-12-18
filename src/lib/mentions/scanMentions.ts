import { v4 as uuidv4 } from 'uuid';
import { getColleagues } from '@/hooks/useColleagues';
import {
  insertNotificationIfAbsent,
  pruneNotifications,
  queryRecordsByRemoteId,
  type AppNotification,
  type NotificationEntity,
} from '@/lib/db/queries/notifications';
import { bodyToPlain, parseBody, viewDescription, type DescriptionMode } from '@/lib/mentions/descriptionFormat';
import {
  canonicalName,
  HIDDEN_TAGS,
  splitMentions,
  textNodesOf,
  type MentionColleague,
} from '@/lib/mentions/mentionText';
import { notify } from '@/lib/notify';
import { formatDisplayName } from '@/lib/utils/nameUtils';
import { useAuthStore } from '@/store/authStore';
import { useSyncStore } from '@/store/syncStore';
import type { Activity, ActivityType, Opportunity } from '@/types/entities';

const SNIPPET_LENGTH = 140;
const SNIPPET_LEAD = 40;
const MAX_TOASTS = 3;
const TYPE_LABELS: Record<ActivityType, string> = { call: 'Call', meeting: 'Meeting', visit: 'Visit', note: 'Note' };

interface Me {
  /** Dynamics user id; null when it couldn't be resolved. */
  id: string | null;
  name: string;
}

/** A pulled record that tags me, before it is linked to its local counterpart. */
export interface MentionMatch {
  entityType: NotificationEntity;
  remoteId: string;
  typeLabel: string;
  snippet: string;
  authorId: string | null;
  authorName: string | null;
}

const sameName = (a: string, b: string) => canonicalName(a) === canonicalName(b);

function authorOf(r: Activity | Opportunity): { id: string | null; name: string | null } {
  if (r.modifiedById || r.modifiedByName) return { id: r.modifiedById ?? null, name: r.modifiedByName ?? null };
  if (!r.createdById) return { id: null, name: null };
  return { id: r.createdById, name: formatDisplayName(r.createdByName) };
}

function isMe(author: { id: string | null; name: string | null }, me: Me): boolean {
  if (me.id && author.id) return me.id === author.id;
  return author.name !== null && sameName(author.name, me.name);
}

// Put around the mention while the text is flattened; html can't contain it and plain text is stripped of it.
const MARK = '\0';

/** The text with my first mention between marks, or null when I'm not in it. */
function markMention(text: string, me: Me, colleagues: MentionColleague[]): string | null {
  let before = '';
  for (const s of splitMentions(text, colleagues)) {
    if (s.kind === 'mention' && sameName(s.colleague.name, me.name)) {
      return before + MARK + s.matched + MARK + text.slice(before.length + s.matched.length);
    }
    before += s.kind === 'text' ? s.text : s.matched;
  }
  return null;
}

const splitsPair = (text: string, at: number) =>
  /[\uD800-\uDBFF]/.test(text.charAt(at - 1)) && /[\uDC00-\uDFFF]/.test(text.charAt(at));

function snippetOf(marked: string): string {
  const flat = marked.replace(/\s+/g, ' ').trim();
  const from = flat.indexOf(MARK);
  const to = flat.lastIndexOf(MARK) - 1;
  const text = flat.split(MARK).join('');

  let start = 0;
  if (to > SNIPPET_LENGTH) {
    start = Math.max(0, Math.min(from - SNIPPET_LEAD, text.length - SNIPPET_LENGTH));
    const space = text.indexOf(' ', start);
    if (space !== -1 && space < from) start = space + 1;
    if (splitsPair(text, start)) start++;
  }
  let end = start + SNIPPET_LENGTH;
  if (splitsPair(text, end)) end--;
  return text.slice(start, end).trim();
}

/** Reads the text as `MentionText` shows it; returns the snippet around my first mention, or null. */
function findSnippet(text: string, mode: DescriptionMode, me: Me, colleagues: MentionColleague[]): string | null {
  if (!/[@&]/.test(text)) return null; // "@" may be stored as an entity
  if (mode === 'plain') {
    const marked = markMention(text.split(MARK).join(''), me, colleagues);
    return marked === null ? null : snippetOf(marked);
  }
  const body = parseBody(text);
  body.querySelectorAll(HIDDEN_TAGS.join(',')).forEach((el) => el.remove());
  for (const node of textNodesOf(body)) {
    const marked = node.data.includes('@') ? markMention(node.data, me, colleagues) : null;
    if (marked === null) continue;
    node.data = marked;
    return snippetOf(bodyToPlain(body));
  }
  return null;
}

export function findMentionNotifications(input: {
  activities: Activity[];
  opportunities: Opportunity[];
  me: Me;
  colleagues: MentionColleague[];
}): MentionMatch[] {
  const { activities, opportunities, me } = input;
  // the full list, so that a longer name is never mistaken for mine
  const colleagues = input.colleagues.some((c) => sameName(c.name, me.name))
    ? input.colleagues
    : [...input.colleagues, { id: me.id ?? '', name: me.name, email: null, photo: null }];

  const matches: MentionMatch[] = [];
  const check = (
    record: Activity | Opportunity,
    entityType: NotificationEntity,
    typeLabel: string,
    { text, mode }: { text: string; mode: DescriptionMode },
  ) => {
    const author = authorOf(record);
    if (!record.remoteId || isMe(author, me)) return;
    const snippet = findSnippet(text, mode, me, colleagues);
    if (snippet === null) return;
    matches.push({
      entityType, remoteId: record.remoteId, typeLabel, snippet, authorId: author.id, authorName: author.name,
    });
  };
  for (const a of activities) {
    if (a.description) check(a, 'activity', TYPE_LABELS[a.type], viewDescription(a.type, a.description));
  }
  for (const o of opportunities) {
    if (o.customerNeed) check(o, 'opportunity', 'Opportunity', { text: o.customerNeed, mode: 'plain' });
  }
  return matches;
}

function resolveMe(colleagues: MentionColleague[]): Me | null {
  const id = useSyncStore.getState().callerD365UserId;
  const accountName = useAuthStore.getState().account?.name?.trim();
  const name = colleagues.find((c) => c.id === id)?.name ?? (accountName ? formatDisplayName(accountName) : null);
  return name ? { id, name } : null;
}

/**
 * Notifies the signed-in user about pulled records that tag them. `silent` stores them as read, without a toast.
 * Returns the number of new notifications, or null when the scan failed. Never throws.
 */
export async function scanMentionsAfterPull(input: {
  activities: Activity[];
  opportunities: Opportunity[];
  silent: boolean;
}): Promise<number | null> {
  const { activities, opportunities, silent } = input;
  try {
    const colleagues = await getColleagues();
    const me = resolveMe(colleagues);
    if (!me) {
      console.error('[mention] Scan skipped: the name of the signed-in user is unknown');
      return null;
    }

    const matches = findMentionNotifications({ activities, opportunities, me, colleagues });
    const remoteIds = (type: NotificationEntity) => matches.filter((m) => m.entityType === type).map((m) => m.remoteId);
    const records = {
      activity: await queryRecordsByRemoteId('activity', remoteIds('activity')),
      opportunity: await queryRecordsByRemoteId('opportunity', remoteIds('opportunity')),
    };

    const now = new Date().toISOString();
    const added: AppNotification[] = [];
    let failed = false;
    for (const m of matches) {
      const record = records[m.entityType].get(m.remoteId);
      if (!record) continue;
      const notification: AppNotification = {
        id: uuidv4(),
        entityType: m.entityType,
        entityId: record.id,
        customerId: record.customerId,
        title: record.customerName ? `${m.typeLabel} · ${record.customerName}` : m.typeLabel,
        snippet: m.snippet,
        authorId: m.authorId,
        authorName: m.authorName,
        createdAt: now,
        readAt: silent ? now : null,
      };
      try {
        if (await insertNotificationIfAbsent(notification)) added.push(notification);
      } catch (err) {
        // the pull won't offer these records again, so one bad row must not cost the others
        console.error(`[mention] Failed to store notification for ${m.entityType} ${record.id}:`, err);
        failed = true;
      }
    }

    if (!silent) {
      if (added.length > MAX_TOASTS) notify(`${added.length} new mentions`);
      else for (const n of added) notify(`${n.authorName ?? 'A colleague'} tagged you`, { description: n.title });
    }
    await pruneNotifications();
    return failed ? null : added.length;
  } catch (err) {
    console.error('[mention] Scan failed:', err);
    return null;
  }
}
