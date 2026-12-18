import { getDb } from '@/lib/db/client';
import type { NotificationRow } from '@/types/db';
import type { ActivityType } from '@/types/entities';

export type NotificationEntity = 'activity' | 'opportunity';

export interface AppNotification {
  id: string;
  entityType: NotificationEntity;
  entityId: string;
  customerId: string | null;
  title: string;
  snippet: string | null;
  authorId: string | null;
  authorName: string | null;
  createdAt: string;
  readAt: string | null;
}

function rowToNotification(row: NotificationRow): AppNotification {
  return {
    id: row.id,
    entityType: row.entity_type as NotificationEntity,
    entityId: row.entity_id,
    customerId: row.customer_id,
    title: row.title,
    snippet: row.snippet,
    authorId: row.author_id,
    authorName: row.author_name,
    createdAt: row.created_at,
    readAt: row.read_at,
  };
}

/** One notification per record: returns false when the record already has one. */
export async function insertNotificationIfAbsent(n: AppNotification): Promise<boolean> {
  const db = await getDb();
  const result = await db.execute(
    `INSERT OR IGNORE INTO notifications (
      id, entity_type, entity_id, customer_id, title, snippet, author_id, author_name, created_at, read_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [
      n.id, n.entityType, n.entityId, n.customerId, n.title, n.snippet, n.authorId, n.authorName, n.createdAt, n.readAt,
    ],
  );
  return result.rowsAffected > 0;
}

/** Older rows are hidden, never deleted: they are the memory that a record was already notified. */
const visibleSince = () => new Date(Date.now() - 90 * 86_400_000).toISOString();

export async function queryRecentNotifications(limit = 30): Promise<AppNotification[]> {
  const db = await getDb();
  const rows = await db.select<NotificationRow[]>(
    `SELECT * FROM notifications WHERE created_at >= $1 ORDER BY created_at DESC LIMIT $2`,
    [visibleSince(), limit],
  );
  return rows.map(rowToNotification);
}

export async function queryUnreadNotificationCount(): Promise<number> {
  const db = await getDb();
  const rows = await db.select<{ count: number }[]>(
    `SELECT COUNT(*) as count FROM notifications WHERE created_at >= $1 AND read_at IS NULL`,
    [visibleSince()],
  );
  return rows[0]?.count ?? 0;
}

export async function markNotificationRead(id: string): Promise<void> {
  const db = await getDb();
  await db.execute(`UPDATE notifications SET read_at = $1 WHERE id = $2 AND read_at IS NULL`, [
    new Date().toISOString(),
    id,
  ]);
}

export async function markAllNotificationsRead(): Promise<void> {
  const db = await getDb();
  await db.execute(`UPDATE notifications SET read_at = $1 WHERE read_at IS NULL`, [new Date().toISOString()]);
}

/** Hidden like an expired one: the row has to stay, or the next change to the record would notify again. */
export async function hideNotification(id: string): Promise<void> {
  const db = await getDb();
  await db.execute(`UPDATE notifications SET created_at = '' WHERE id = $1`, [id]);
}

export interface LocalRecord {
  id: string;
  customerId: string | null;
  customerName: string | null;
}

const ENTITY_TABLE: Record<NotificationEntity, string> = { activity: 'activities', opportunity: 'opportunities' };
const CHUNK = 500; // SQLite limits the number of parameters per query

/** The tagged record as it is now; null when it no longer exists locally. */
export async function queryNotificationRecord(
  entityType: NotificationEntity,
  id: string,
): Promise<{ customerId: string | null } | null> {
  const db = await getDb();
  const rows = await db.select<{ customer_id: string | null }[]>(
    `SELECT customer_id FROM ${ENTITY_TABLE[entityType]} WHERE id = $1`,
    [id],
  );
  return rows.length > 0 ? { customerId: rows[0].customer_id } : null;
}

/** The local counterparts of pulled records, by remote id; records that don't exist locally are left out. */
export async function queryRecordsByRemoteId(
  entityType: NotificationEntity,
  remoteIds: string[],
): Promise<Map<string, LocalRecord>> {
  const found = new Map<string, LocalRecord>();
  if (remoteIds.length === 0) return found;
  const db = await getDb();
  for (let i = 0; i < remoteIds.length; i += CHUNK) {
    const chunk = remoteIds.slice(i, i + CHUNK);
    const rows = await db.select<
      { id: string; remote_id: string; customer_id: string | null; customer_name: string | null }[]
    >(
      `SELECT r.id, r.remote_id, r.customer_id, c.name AS customer_name
       FROM ${ENTITY_TABLE[entityType]} r
       LEFT JOIN customers c ON c.id = r.customer_id
       WHERE r.remote_id IN (${chunk.map((_, j) => `$${j + 1}`).join(',')})`,
      chunk,
    );
    for (const row of rows) {
      found.set(row.remote_id, { id: row.id, customerId: row.customer_id, customerName: row.customer_name });
    }
  }
  return found;
}

export interface LocalMentionText extends LocalRecord {
  entityType: NotificationEntity;
  /** null for an opportunity. */
  activityType: ActivityType | null;
  text: string;
}

/** Every local text that can hold a tag; an "@" may be stored as an html entity. */
export async function queryLocalMentionTexts(): Promise<LocalMentionText[]> {
  const db = await getDb();
  const load = async (entityType: NotificationEntity, type: string, text: string): Promise<LocalMentionText[]> => {
    const rows = await db.select<
      { id: string; type: ActivityType | null; text: string; customer_id: string | null; customer_name: string | null }[]
    >(
      `SELECT r.id, ${type} AS type, ${text} AS text, r.customer_id, c.name AS customer_name
       FROM ${ENTITY_TABLE[entityType]} r
       LEFT JOIN customers c ON c.id = r.customer_id
       WHERE ${text} LIKE '%@%' OR ${text} LIKE '%&#%' OR ${text} LIKE '%&commat%'`,
    );
    return rows.map((row) => ({
      entityType,
      id: row.id,
      activityType: row.type,
      text: row.text,
      customerId: row.customer_id,
      customerName: row.customer_name,
    }));
  };
  return [
    ...(await load('activity', 'r.type', 'r.description')),
    ...(await load('opportunity', 'NULL', 'r.customer_need')),
  ];
}
