import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Activity, ActivityType, Contact, FollowUp, Opportunity } from '@/types/entities';

/** The real sync, schema and queries on an in-memory SQLite; only Dynamics is fake. */
interface Sqlite {
  exec(sql: string): void;
  prepare(sql: string): {
    run(...params: unknown[]): { changes: number; lastInsertRowid: number };
    all(...params: unknown[]): Record<string, unknown>[];
  };
}
type Kind = 'activity' | 'followup' | 'contact' | 'opportunity';
type Entity = Activity | FollowUp | Contact | Opportunity;
interface ServerRecord {
  kind: Kind;
  record: Entity;
}

const { DatabaseSync } = process.getBuiltinModule('node:sqlite' as 'node:fs') as unknown as {
  DatabaseSync: new (path: string) => Sqlite;
};
const sqlite = new DatabaseSync(':memory:');
const numbered = (sql: string) => sql.replace(/\$(\d+)/g, '?$1');

/** Dynamics: what it holds, and whether it accepts pushes. */
const dynamics = { records: [] as ServerRecord[], rejectsPush: false };
const notify = vi.fn();

vi.mock('@tauri-apps/plugin-sql', () => ({
  default: {
    load: async () => ({
      execute: async (sql: string, params: unknown[] = []) => {
        const result = sqlite.prepare(numbered(sql)).run(...params);
        return { rowsAffected: Number(result.changes), lastInsertId: Number(result.lastInsertRowid) };
      },
      select: async (sql: string, params: unknown[] = []) => sqlite.prepare(numbered(sql)).all(...params),
    }),
  },
}));
vi.mock('@/lib/utils/offlineUtils', () => ({ isTauriApp: () => true, isOnline: () => true }));
vi.mock('@/lib/auth/authHelpers', () => ({ getAccessToken: async () => 'tok' }));
vi.mock('@/hooks/useColleagues', () => ({
  invalidateColleagues: vi.fn(),
  getColleagues: async () => [{ id: 'me', name: 'Dylan Hias', email: null, photo: null }],
}));
vi.mock('@/lib/notify', () => ({ notify: (...a: unknown[]) => notify(...a) }));
vi.mock('@/lib/sync/d365UserAdapter', () => ({
  fetchD365TeamUserIds: async () => new Set(),
  fetchCloudBeluxSalesUsers: async () => [],
  fetchCloudBeluxSalesUserIds: async () => new Set(),
  fetchBelgiumTeamUsers: async () => [],
}));
vi.mock('@/lib/sync/d365Adapter', () => {
  const pull = async (kind: Kind, since?: string) =>
    dynamics.records
      .filter((r) => r.kind === kind && (!since || r.record.updatedAt > since))
      .map(({ record }) => ({ ...record, id: kind === 'contact' ? record.remoteId : crypto.randomUUID() }));
  const pullActivities = async (types: ActivityType[], since?: string) =>
    (await pull('activity', since)).filter((r) => 'type' in r && types.includes(r.type));
  const remove = async (_token: string, remoteId: string) => {
    dynamics.records = dynamics.records.filter((r) => r.record.remoteId !== remoteId);
  };
  const push = (kind: Kind) => async (_token: string, record: Entity) => {
    if (dynamics.rejectsPush) throw new Error('400');
    const stored = { kind, record: { ...record, updatedAt: new Date().toISOString() } };
    dynamics.records = [...dynamics.records.filter((r) => r.record.remoteId !== record.remoteId), stored];
    return record.remoteId;
  };
  return {
    getD365Adapter: () => ({
      whoAmI: async () => 'me',
      fetchOptionSets: async () => [],
      fetchLookupTables: async () => [],
      fetchCustomers: async () => [],
      fetchPhoneCalls: (_t: string, _c: unknown, since?: string) => pullActivities(['call'], since),
      fetchAnnotations: (_t: string, _c: unknown, since?: string) => pullActivities(['note'], since),
      fetchContacts: (_t: string, _c: unknown, since?: string) => pull('contact', since),
      fetchAppointments: (_t: string, _c: unknown, since?: string) => pullActivities(['meeting', 'visit'], since),
      fetchTasks: (_t: string, _c: unknown, since?: string) => pull('followup', since),
      fetchOpportunities: (_t: string, _c: unknown, _o: unknown, since?: string) => pull('opportunity', since),
      pushContact: push('contact'),
      pushActivity: push('activity'),
      pushFollowUp: push('followup'),
      pushOpportunity: push('opportunity'),
      deleteContact: remove,
      deleteActivity: remove,
      deleteFollowUp: remove,
      deleteOpportunity: remove,
    }),
  };
});

import { createActivity, createContact, createFollowUp, createOpportunity } from '@/__tests__/mocks/factories';
import { initDb } from '@/lib/db/client';
import { updateActivity, upsertPulledActivity } from '@/lib/db/queries/activities';
import { upsertContact, upsertContactBulk } from '@/lib/db/queries/contacts';
import { insertPendingDelete } from '@/lib/db/queries/pendingDeletes';
import { getAppSetting } from '@/lib/db/queries/sync';
import { updateFollowUp, upsertPulledFollowUp } from '@/lib/db/queries/followups';
import { updateOpportunity, upsertPulledOpportunity } from '@/lib/db/queries/opportunities';
import { directPushActivity, directPushContact, directPushFollowUp, directPushOpportunity } from '@/lib/sync/directPushService';
import { runFullSync } from '@/lib/sync/syncService';

const iso = (time: string) => `2026-12-18T${time}:00.000Z`;
const clock = (time: string) => vi.setSystemTime(new Date(iso(time)));
const base = { remoteId: 'r1', customerId: 'c1', syncStatus: 'synced' as const };

interface Scenario {
  kind: Kind;
  table: string;
  /** How a queued delete names this kind of record. */
  deleteType: string;
  column: string;
  make: (value: string, updatedAt: string) => Entity;
  /** What the edit form does: store the edit, then push it straight away. */
  save: (id: string, value: string) => Promise<void>;
  push: (id: string, value: string) => Promise<unknown>;
  upsertOne: (value: string, updatedAt: string) => Promise<boolean>;
}
const activity = (subject: string, over: Partial<Activity> = {}) => createActivity({ ...base, subject, ...over });
const followUp = (title: string, over: Partial<FollowUp> = {}) => createFollowUp({ ...base, title, ...over });
const contact = (jobTitle: string, over: Partial<Contact> = {}) => createContact({ ...base, id: 'r1', jobTitle, ...over });
const opportunity = (subject: string, over: Partial<Opportunity> = {}) => createOpportunity({ ...base, subject, ...over });

const scenarios: Scenario[] = [
  {
    kind: 'activity', table: 'activities', deleteType: 'appointment', column: 'subject',
    make: (v, updatedAt) => activity(v, { updatedAt }),
    save: (id, v) => updateActivity(activity(v, { id })),
    push: (id, v) => directPushActivity(activity(v, { id })),
    upsertOne: (v, updatedAt) => upsertPulledActivity(activity(v, { updatedAt })),
  },
  {
    kind: 'followup', table: 'follow_ups', deleteType: 'task', column: 'title',
    make: (v, updatedAt) => followUp(v, { updatedAt }),
    save: (id, v) => updateFollowUp(followUp(v, { id })),
    push: (id, v) => directPushFollowUp(followUp(v, { id })),
    upsertOne: (v, updatedAt) => upsertPulledFollowUp(followUp(v, { updatedAt })),
  },
  {
    kind: 'contact', table: 'contacts', deleteType: 'contact', column: 'job_title',
    make: (v, updatedAt) => contact(v, { updatedAt }),
    save: (id, v) => upsertContact(contact(v, { id, syncStatus: 'pending', updatedAt: new Date().toISOString() })),
    push: (id, v) => directPushContact(contact(v, { id })),
    upsertOne: (v, updatedAt) => upsertContactBulk(contact(v, { updatedAt })),
  },
  {
    kind: 'opportunity', table: 'opportunities', deleteType: 'opportunity', column: 'subject',
    make: (v, updatedAt) => opportunity(v, { updatedAt }),
    save: (id, v) => updateOpportunity(opportunity(v, { id })),
    push: (id, v) => directPushOpportunity(opportunity(v, { id })),
    upsertOne: (v, updatedAt) => upsertPulledOpportunity(opportunity(v, { updatedAt })),
  },
];

const sync = async (time: string, pushPending = true) => {
  clock(time);
  await runFullSync('tok', { d365: true, powerBi: false, pushPending });
};

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  clock('09:00');
  for (const method of ['log', 'error', 'warn', 'time', 'timeEnd'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
  await initDb();
  sqlite.exec(`DELETE FROM notifications; DELETE FROM pending_deletes; DELETE FROM sync_records;
    DELETE FROM activities; DELETE FROM follow_ups; DELETE FROM contacts; DELETE FROM opportunities; DELETE FROM customers;
    INSERT INTO customers (id, name, synced_at) VALUES ('c1', 'Acme', '2026-01-01');
    INSERT OR REPLACE INTO app_settings (key, value) VALUES ('mentions_initialized', '1');
    UPDATE app_settings SET value = '${iso('09:30')}' WHERE key = 'last_d365_sync'`);
  Object.assign(dynamics, { records: [], rejectsPush: false });
  notify.mockReset();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe.each(scenarios)('sync of a changed $kind', ({ kind, table, deleteType, column, make, save, push, upsertOne }) => {
  const onServer = (value: string, time: string) => {
    dynamics.records = [{ kind, record: make(value, iso(time)) }];
  };
  const rows = () =>
    sqlite.prepare(`SELECT ${column} AS value, sync_status AS status FROM ${table}`).all().map((r) => ({ ...r }));
  const localId = () => String(sqlite.prepare(`SELECT id FROM ${table}`).all()[0].id);

  /** Pulled at 10:02, edited at 10:10, rejected by Dynamics at 10:12. */
  const failedEdit = async () => {
    onServer('server', '10:00');
    await sync('10:02');
    clock('10:10');
    await save(localId(), 'my edit');
    dynamics.rejectsPush = true;
    await sync('10:12');
    expect(rows()).toEqual([{ value: 'my edit', status: 'error' }]);
  };

  it('keeps an edit Dynamics rejected when a colleague changes the record later', async () => {
    await failedEdit();
    onServer('colleague', '10:20');
    await sync('10:32');
    expect(rows()).toEqual([{ value: 'my edit', status: 'error' }]);
  });

  it('keeps an edit Dynamics rejected when the record is pulled on its own', async () => {
    await failedEdit();
    expect(await upsertOne('colleague', iso('10:20'))).toBe(false);
    expect(rows()).toEqual([{ value: 'my edit', status: 'error' }]);
  });

  it.each(['the direct push', 'the next sync'])('takes server changes again once the edit is saved again and sent by %s', async (via) => {
    await failedEdit();
    onServer('colleague', '10:20');
    await sync('10:32');

    dynamics.rejectsPush = false;
    clock('10:40');
    await save(localId(), 'second try');
    if (via === 'the direct push') await push(localId(), 'second try');
    else await sync('10:41');
    expect(rows()).toEqual([{ value: 'second try', status: 'synced' }]);
    expect(dynamics.records).toHaveLength(1);
    expect(Object.values(dynamics.records[0].record)).toContain('second try');

    onServer('colleague again', '10:50');
    await sync('11:02');
    expect(rows()).toEqual([{ value: 'colleague again', status: 'synced' }]);
  });

  it('leaves a record that never reached Dynamics alone', async () => {
    onServer('created here', '10:00');
    await sync('10:02');
    sqlite.exec(`UPDATE ${table} SET id = 'local', remote_id = NULL, sync_status = 'error'`);
    onServer('server', '10:10');
    await sync('10:32');
    expect(rows()).toHaveLength(2);
    expect(rows()).toContainEqual({ value: 'created here', status: 'error' });
  });

  it('keeps a record deleted here away when it changed after the last sync', async () => {
    onServer('colleague', '10:10');
    await insertPendingDelete(deleteType, 'r1');
    await sync('10:32');
    expect(rows()).toEqual([]);
    expect(dynamics.records).toEqual([]);
    await sync('11:02');
    expect(rows()).toEqual([]);
  });

  it('still pulls a record when the queued delete is for another type or id', async () => {
    onServer('server', '10:10');
    await insertPendingDelete(deleteType === 'task' ? 'contact' : 'task', 'r1');
    await insertPendingDelete(deleteType, 'r2');
    await sync('10:32', false);
    expect(rows()).toEqual([{ value: 'server', status: 'synced' }]);
  });

  it('writes nothing and fetches again next time when the queued deletes cannot be read', async () => {
    onServer('server', '10:10');
    sqlite.exec('ALTER TABLE pending_deletes RENAME TO unreadable');
    try {
      await sync('10:32', false);
    } finally {
      sqlite.exec('ALTER TABLE unreadable RENAME TO pending_deletes');
    }
    expect(rows()).toEqual([]);
    expect(await getAppSetting('last_d365_sync')).toBe(iso('09:30'));
    expect(sqlite.prepare('SELECT status FROM sync_records').all().map((r) => r.status)).toEqual(['error']);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('[sync]'), expect.any(Error));

    await sync('11:02', false);
    expect(rows()).toEqual([{ value: 'server', status: 'synced' }]);
  });
});

describe('sync of an activity that was deleted here', () => {
  it.each<[ActivityType, string]>([
    ['call', 'phonecall'],
    ['meeting', 'appointment'],
    ['visit', 'appointment'],
    ['note', 'annotation'],
  ])('keeps a %s away and does not notify about a tag in it', async (type, deleteType) => {
    const tagged = (remoteId: string) => ({
      kind: 'activity' as const,
      record: activity(remoteId, { type, remoteId, description: '<p>@Dylan Hias</p>', updatedAt: iso('10:10') }),
    });
    dynamics.records = [tagged('deleted'), tagged('kept')];
    await insertPendingDelete(deleteType, 'deleted');
    await sync('10:32');
    expect(sqlite.prepare('SELECT remote_id AS id FROM activities').all().map((r) => r.id)).toEqual(['kept']);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(sqlite.prepare('SELECT id FROM notifications').all()).toHaveLength(1);
  });
});
