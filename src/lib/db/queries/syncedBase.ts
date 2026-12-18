import { getDb, type SyncedTable } from '@/lib/db/client';

/** What every synced table has; `synced_base` is explained at `createSyncedBaseTriggers`. */
export interface SyncedRow {
  id: string;
  sync_status: string;
  remote_id: string | null;
  updated_at: string;
  synced_base?: string | null;
}

/** On a synced row: sent from here and not pulled since, so the next pull has to ask for it by id. */
const FETCH_AGAIN = '{}';
/** Keeps the request short; newer ones go first. */
const MAX_FETCH_AGAIN = 100;

export async function queryStoredRow<Row extends SyncedRow>(table: SyncedTable, id: string): Promise<Row | null> {
  const db = await getDb();
  const rows = await db.select<Row[]>(`SELECT * FROM ${table} WHERE id = $1`, [id]);
  return rows[0] ?? null;
}

/** Marks `sent`, the row as it was read for the push, as synced, unless it was edited while on its way. */
export async function markRowSynced(table: SyncedTable, sent: SyncedRow, remoteId: string): Promise<void> {
  const db = await getDb();
  const result = await db.execute(
    `UPDATE ${table} SET sync_status = 'synced', remote_id = $1, updated_at = $2, synced_base = '${FETCH_AGAIN}' WHERE id = $3 AND updated_at = $4`,
    [remoteId, new Date().toISOString(), sent.id, sent.updated_at]
  );
  if (result.rowsAffected > 0) return;
  // The newer edit still has to go out, compared with what Dynamics has now.
  await db.execute(
    `UPDATE ${table} SET remote_id = $1, synced_base = $2 WHERE id = $3`,
    [remoteId, JSON.stringify({ ...sent, synced_base: undefined }), sent.id]
  );
}

/**
 * Dynamics ids of rows that were sent but not pulled since. While such a row was waiting, pulls skipped it, and when
 * nothing was left to send Dynamics gave it no new modification date, so the date alone does not bring it back.
 */
export async function queryRemoteIdsToFetchAgain(table: SyncedTable): Promise<string[]> {
  const db = await getDb();
  const rows = await db.select<{ remote_id: string }[]>(
    `SELECT remote_id FROM ${table} WHERE sync_status = 'synced' AND synced_base IS NOT NULL AND remote_id IS NOT NULL
     ORDER BY updated_at DESC LIMIT ${MAX_FETCH_AGAIN}`
  );
  return rows.map((r) => r.remote_id);
}
