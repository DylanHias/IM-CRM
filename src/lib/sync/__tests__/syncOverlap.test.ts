import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Activity, Contact, FollowUp, Opportunity } from '@/types/entities';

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
vi.mock('@/hooks/useColleagues', () => ({ invalidateColleagues: vi.fn(), getColleagues: async () => [] }));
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
      fetchPhoneCalls: async () => [],
      fetchAnnotations: async () => [],
      fetchContacts: (_t: string, _c: unknown, since?: string) => pull('contact', since),
      fetchAppointments: (_t: string, _c: unknown, since?: string) => pull('activity', since),
      fetchTasks: (_t: string, _c: unknown, since?: string) => pull('followup', since),
      fetchOpportunities: (_t: string, _c: unknown, _o: unknown, since?: string) => pull('opportunity', since),
      pushContact: push('contact'),
      pushActivity: push('activity'),
      pushFollowUp: push('followup'),
      pushOpportunity: push('opportunity'),
    }),
  };
});

import { createActivity, createContact, createFollowUp, createOpportunity } from '@/__tests__/mocks/factories';
import { initDb } from '@/lib/db/client';
import { updateActivity, upsertPulledActivity } from '@/lib/db/queries/activities';
import { upsertContact, upsertContactBulk } from '@/lib/db/queries/contacts';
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
    kind: 'activity', table: 'activities', column: 'subject',
    make: (v, updatedAt) => activity(v, { updatedAt }),
    save: (id, v) => updateActivity(activity(v, { id })),
    push: (id, v) => directPushActivity(activity(v, { id })),
    upsertOne: (v, updatedAt) => upsertPulledActivity(activity(v, { updatedAt })),
  },
  {
    kind: 'followup', table: 'follow_ups', column: 'title',
    make: (v, updatedAt) => followUp(v, { updatedAt }),
    save: (id, v) => updateFollowUp(followUp(v, { id })),
    push: (id, v) => directPushFollowUp(followUp(v, { id })),
    upsertOne: (v, updatedAt) => upsertPulledFollowUp(followUp(v, { updatedAt })),
  },
  {
    kind: 'contact', table: 'contacts', column: 'job_title',
    make: (v, updatedAt) => contact(v, { updatedAt }),
    save: (id, v) => upsertContact(contact(v, { id, syncStatus: 'pending', updatedAt: new Date().toISOString() })),
    push: (id, v) => directPushContact(contact(v, { id })),
    upsertOne: (v, updatedAt) => upsertContactBulk(contact(v, { updatedAt })),
  },
  {
    kind: 'opportunity', table: 'opportunities', column: 'subject',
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
    UPDATE app_settings SET value = '${iso('09:30')}' WHERE key = 'last_d365_sync'`);
  Object.assign(dynamics, { records: [], rejectsPush: false });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe.each(scenarios)('sync of a changed $kind', ({ kind, table, column, make, save, push, upsertOne }) => {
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
});
