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

const deletedByUser = new Set<string>();

/**
 * Deletes one record because the user asked for it. Only this counts as a reason to delete it in Dynamics too: rows
 * also disappear when the local database is cleared.
 */
export async function deleteRowForUser(table: SyncedTable, id: string): Promise<void> {
  const db = await getDb();
  await db.execute(`DELETE FROM ${table} WHERE id=$1`, [id]);
  deletedByUser.add(`${table}:${id}`);
}

export const wasDeletedByUser = (table: SyncedTable, id: string): boolean => deletedByUser.has(`${table}:${id}`);

/** For a record that may be back: a contact that is pulled again keeps its id. */
export const forgetUserDelete = (table: SyncedTable, id: string): boolean => deletedByUser.delete(`${table}:${id}`);

type StoredBase<Row> = Row & { attempts?: Row[] };

function parseBase<Row extends SyncedRow>(row: Row): { base: Row; attempts: Row[] } | null {
  if (!row.remote_id || row.sync_status === 'synced' || !row.synced_base) return null;
  const { attempts = [], ...base } = JSON.parse(row.synced_base) as StoredBase<Row>;
  return { base: base as unknown as Row, attempts };
}

/**
 * What Dynamics may hold of this row: the last synced version, and every version sent since without a clear answer.
 * Empty when that is unknown.
 */
export function possibleVersions<Row extends SyncedRow>(row: Row): Row[] {
  if (row.remote_id && row.sync_status === 'synced') return [row];
  const stored = parseBase(row);
  return stored ? [stored.base, ...stored.attempts] : [];
}

async function setSyncedBase(table: SyncedTable, id: string, syncedBase: string | null): Promise<void> {
  const db = await getDb();
  await db.execute(`UPDATE ${table} SET synced_base = $1 WHERE id = $2 AND sync_status != 'synced'`, [syncedBase, id]);
}

/** Stores `row` as a version Dynamics may hold. Done before it is sent, so that a lost answer or a restart can't lose it. */
export async function addAttempt<Row extends SyncedRow>(table: SyncedTable, row: Row): Promise<void> {
  const stored = parseBase(row);
  // Every edit has its own updated_at: without one this version is already there.
  if (!stored || stored.attempts.some((a) => a.updated_at === row.updated_at)) return;
  const attempts = [...stored.attempts, { ...row, synced_base: undefined }];
  await setSyncedBase(table, row.id, JSON.stringify({ ...stored.base, attempts }));
}

/** Undoes `addAttempt` after a refusal: Dynamics still holds what it held when `row` was read. */
export async function removeAttempt(table: SyncedTable, row: SyncedRow): Promise<void> {
  if (parseBase(row)) await setSyncedBase(table, row.id, row.synced_base ?? null);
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
