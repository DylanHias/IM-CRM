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

interface FakeDynamics {
  records: ServerRecord[];
  rejectsPush: boolean;
  failsFetch: boolean;
  /** The HTTP status a delete gets; 204 removes the record. */
  deleteStatus: number;
  /** Runs once the records of `kind` are read but not yet delivered, as in a slow fetch. */
  duringFetch: { kind: Kind; run: () => void } | null;
  /** Runs while a record is being sent. */
  duringPush: ((id: string) => void) | null;
}
const healthy: FakeDynamics = { records: [], rejectsPush: false, failsFetch: false, deleteStatus: 204, duringFetch: null, duringPush: null };
const dynamics: FakeDynamics = { ...healthy };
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
vi.mock('@/lib/sync/d365Adapter', async (original) => {
  const { getD365Adapter: realAdapter } = await original<typeof import('@/lib/sync/d365Adapter')>();
  const pull = async (kind: Kind, since?: string) => {
    if (dynamics.failsFetch) throw new Error('503');
    const found = dynamics.records
      .filter((r) => r.kind === kind && (!since || r.record.updatedAt > since))
      .map(({ record }) => ({ ...record, id: kind === 'contact' ? record.remoteId : crypto.randomUUID() }));
    await Promise.resolve(); // the parallel fetches of one kind have all read by now
    if (dynamics.duringFetch?.kind === kind) dynamics.duringFetch.run();
    return found;
  };
  const pullActivities = async (types: ActivityType[], since?: string) =>
    (await pull('activity', since)).filter((r) => 'type' in r && types.includes(r.type));
  const push = (kind: Kind) => async (_token: string, record: Entity) => {
    if (dynamics.rejectsPush) throw new Error('400');
    dynamics.duringPush?.(record.id);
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
      // the real deletes, answered by fetchFromDynamics
      deleteContact: (t: string, id: string) => realAdapter().deleteContact(t, id),
      deleteActivity: (t: string, id: string, type: string) => realAdapter().deleteActivity(t, id, type),
      deleteFollowUp: (t: string, id: string) => realAdapter().deleteFollowUp(t, id),
      deleteOpportunity: (t: string, id: string) => realAdapter().deleteOpportunity(t, id),
    }),
  };
});

import { createActivity, createContact, createFollowUp, createOpportunity } from '@/__tests__/mocks/factories';
import { initDb } from '@/lib/db/client';
import { updateActivity, upsertPulledActivity } from '@/lib/db/queries/activities';
import { upsertContact, upsertContactBulk } from '@/lib/db/queries/contacts';
import { insertPendingDelete } from '@/lib/db/queries/pendingDeletes';
import { getAppSetting, getLastSyncTimes, setAppSetting } from '@/lib/db/queries/sync';
import { updateFollowUp, upsertPulledFollowUp } from '@/lib/db/queries/followups';
import { updateOpportunity, upsertPulledOpportunity } from '@/lib/db/queries/opportunities';
import { directPushActivity, directPushContact, directPushFollowUp, directPushOpportunity } from '@/lib/sync/directPushService';
import { pushPendingChanges, resetSyncWatermark, runFullSync } from '@/lib/sync/syncService';
import { useSyncStore } from '@/store/syncStore';

const fetchFromDynamics = async (url: string) => {
  if (dynamics.deleteStatus !== 204) return new Response('refused', { status: dynamics.deleteStatus });
  dynamics.records = dynamics.records.filter((r) => !url.endsWith(`(${r.record.remoteId})`));
  return new Response(null, { status: 204 });
};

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
  /** What the edit form does: store the edit, then push it straight away. A form opened before the record was sent has no remoteId. */
  save: (id: string, value: string, remoteId?: string | null) => Promise<void>;
  push: (id: string, value: string, remoteId?: string | null) => Promise<unknown>;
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
    save: (id, v, remoteId = 'r1') => updateActivity(activity(v, { id, remoteId })),
    push: (id, v, remoteId = 'r1') => directPushActivity(activity(v, { id, remoteId })),
    upsertOne: (v, updatedAt) => upsertPulledActivity(activity(v, { updatedAt })),
  },
  {
    kind: 'followup', table: 'follow_ups', deleteType: 'task', column: 'title',
    make: (v, updatedAt) => followUp(v, { updatedAt }),
    save: (id, v, remoteId = 'r1') => updateFollowUp(followUp(v, { id, remoteId })),
    push: (id, v, remoteId = 'r1') => directPushFollowUp(followUp(v, { id, remoteId })),
    upsertOne: (v, updatedAt) => upsertPulledFollowUp(followUp(v, { updatedAt })),
  },
  {
    kind: 'contact', table: 'contacts', deleteType: 'contact', column: 'job_title',
    make: (v, updatedAt) => contact(v, { updatedAt }),
    save: (id, v, remoteId = 'r1') => upsertContact(contact(v, { id, remoteId, syncStatus: 'pending', updatedAt: new Date().toISOString() })),
    push: (id, v, remoteId = 'r1') => directPushContact(contact(v, { id, remoteId })),
    upsertOne: (v, updatedAt) => upsertContactBulk(contact(v, { updatedAt })),
  },
  {
    kind: 'opportunity', table: 'opportunities', deleteType: 'opportunity', column: 'subject',
    make: (v, updatedAt) => opportunity(v, { updatedAt }),
    save: (id, v, remoteId = 'r1') => updateOpportunity(opportunity(v, { id, remoteId })),
    push: (id, v, remoteId = 'r1') => directPushOpportunity(opportunity(v, { id, remoteId })),
    upsertOne: (v, updatedAt) => upsertPulledOpportunity(opportunity(v, { updatedAt })),
  },
];

/** Pulled counts in the sync history, oldest first. */
const pulledCounts = () =>
  sqlite.prepare(`SELECT records_pulled AS n FROM sync_records WHERE sync_type = 'd365' ORDER BY id`).all().map((r) => r.n);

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
    DELETE FROM app_settings WHERE key = 'last_d365_sync_finished';
    INSERT OR REPLACE INTO app_settings (key, value) VALUES ('mentions_initialized', '1');
    UPDATE app_settings SET value = '${iso('09:30')}' WHERE key = 'last_d365_sync'`);
  vi.stubEnv('NEXT_PUBLIC_D365_BASE_URL', 'https://d365.example.com');
  vi.stubGlobal('fetch', fetchFromDynamics);
  Object.assign(dynamics, healthy);
  notify.mockReset();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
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

  it('is sent again by itself after a rejection', async () => {
    await failedEdit();
    dynamics.rejectsPush = false;
    await sync('10:32');
    expect(rows()).toEqual([{ value: 'my edit', status: 'synced' }]);
    expect(Object.values(dynamics.records[0].record)).toContain('my edit');
  });

  it('is not created twice when a form opened before a retry sent it is saved', async () => {
    onServer('server', '10:00');
    await sync('10:02');
    clock('10:10');
    await save(localId(), 'my edit', null);
    await push(localId(), 'my edit', null);
    expect(dynamics.records.map((r) => r.record.remoteId)).toEqual(['r1']);
    expect(rows()).toEqual([{ value: 'my edit', status: 'synced' }]);
  });

  it('is not created twice when it is saved and sent while a sync is working through the queue', async () => {
    onServer('created here', '10:00');
    await sync('10:02');
    sqlite.exec(`UPDATE ${table} SET id = 'a', remote_id = NULL, sync_status = 'error';
      CREATE TEMP TABLE copy AS SELECT * FROM ${table}; UPDATE copy SET id = 'b';
      INSERT INTO ${table} SELECT * FROM copy; DROP TABLE copy`);
    dynamics.records = [];
    dynamics.duringPush = (id) => {
      dynamics.duringPush = null;
      sqlite.exec(`UPDATE ${table} SET remote_id = 'sent-meanwhile', sync_status = 'synced' WHERE id != '${id}'`);
    };
    await pushPendingChanges('tok');
    expect(dynamics.records.map((r) => r.record.remoteId)).toEqual([null, 'sent-meanwhile']);
  });

  it('sends a record that never reached Dynamics at the next push, and leaves it alone until then', async () => {
    onServer('created here', '10:00');
    await sync('10:02');
    sqlite.exec(`UPDATE ${table} SET id = 'local', remote_id = NULL, sync_status = 'error'`);
    onServer('server', '10:10');
    await sync('10:31', false);
    expect(rows()).toHaveLength(2);
    expect(rows()).toContainEqual({ value: 'created here', status: 'error' });
    await sync('10:32');
    expect(rows()).toHaveLength(2);
    expect(rows()).toContainEqual({ value: 'created here', status: 'synced' });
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

  const queued = () => sqlite.prepare('SELECT remote_id AS id FROM pending_deletes').all().map((r) => r.id);

  it.each([
    ['stops retrying a delete Dynamics refuses, so the record comes back', 403, [], [{ value: 'server', status: 'synced' }]],
    ['keeps retrying a delete that fails for another reason, so the record stays away', 500, ['r1'], []],
  ])('%s', async (_name, status, queue, pulledAgain) => {
    onServer('server', '10:00');
    await sync('10:02');
    sqlite.exec(`DELETE FROM ${table}`);
    await insertPendingDelete(deleteType, 'r1');
    dynamics.deleteStatus = status;
    await sync('10:04');
    expect(queued()).toEqual(queue);
    expect(rows()).toEqual([]);
    await sync('10:05');
    expect(queued()).toEqual(queue);
    expect(rows()).toEqual(pulledAgain);
  });

  it('reports a delete that keeps failing, and nothing once it succeeds', async () => {
    await insertPendingDelete(deleteType, 'r1');
    dynamics.deleteStatus = 500;
    await sync('10:04');
    expect(useSyncStore.getState().syncErrors.map((e) => e.message)).toEqual([expect.stringContaining('delete')]);
    dynamics.deleteStatus = 204;
    await sync('10:05');
    expect(useSyncStore.getState().syncErrors).toEqual([]);
  });

  it('reports an edit Dynamics rejected', async () => {
    await failedEdit();
    expect(useSyncStore.getState().syncErrors.map((e) => e.message)).toEqual([expect.stringContaining('Failed to push')]);
  });

  it('clears a refused delete left in the queue by an older version; the record returns when it changes', async () => {
    onServer('server', '08:00');
    await insertPendingDelete(deleteType, 'r1');
    dynamics.deleteStatus = 403;
    await sync('10:32');
    expect(queued()).toEqual([]);
    onServer('colleague', '10:40');
    await sync('11:02');
    expect(rows()).toEqual([{ value: 'colleague', status: 'synced' }]);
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

  it.each([
    ['made while the sync was fetching', '10:03'],
    ['stamped just before the sync but visible only after the fetch', '10:00'],
  ])('picks up a change %s in the next sync', async (_name, changedAt) => {
    onServer('server', '09:50');
    dynamics.duringFetch = {
      kind,
      run: () => {
        clock('10:04');
        onServer('colleague', changedAt);
      },
    };
    await sync('10:02');
    expect(rows()).toEqual([{ value: 'server', status: 'synced' }]);

    dynamics.duringFetch = null;
    await sync('10:32');
    expect(rows()).toEqual([{ value: 'colleague', status: 'synced' }]);
  });

  it('keeps an edit Dynamics rejected when the unchanged record is fetched again', async () => {
    onServer('server', '10:00');
    await sync('10:02');
    clock('10:03');
    await save(localId(), 'my edit');
    dynamics.rejectsPush = true;
    await sync('10:04');
    await sync('10:32');
    expect(rows()).toEqual([{ value: 'my edit', status: 'error' }]);
  });

  it('keeps a record deleted here away when it is fetched again', async () => {
    onServer('server', '10:00');
    await sync('10:02');
    sqlite.exec(`DELETE FROM ${table}`);
    await insertPendingDelete(deleteType, 'r1');
    await sync('10:04');
    expect(rows()).toEqual([]);
    expect(dynamics.records).toEqual([]);
    await sync('10:05');
    expect(rows()).toEqual([]);
  });

  it('counts a record once per change, however often it is fetched', async () => {
    onServer('server', '10:00');
    await sync('10:02');
    await sync('10:03');
    expect(rows()).toHaveLength(1);
    onServer('colleague', '10:04');
    await sync('10:05');
    await sync('10:06');
    expect(rows()).toEqual([{ value: 'colleague', status: 'synced' }]);
    expect(pulledCounts()).toEqual([1, 0, 1, 0]);
  });

  it('settles a record that was just sent from here after one pull', async () => {
    onServer('server', '10:00');
    await sync('10:02');
    clock('10:10');
    await save(localId(), 'my edit');
    await push(localId(), 'my edit');
    onServer('my edit', '10:11'); // the clock of Dynamics runs a little ahead
    await sync('10:12');
    await sync('10:13');
    expect(rows()).toEqual([{ value: 'my edit', status: 'synced' }]);
    expect(pulledCounts()).toEqual([1, 1, 0]);
  });

  it('still fills in unchanged records after the watermark is reset', async () => {
    onServer('server', '10:00');
    await sync('10:02');
    sqlite.exec(`UPDATE ${table} SET ${column} = ''`);
    await resetSyncWatermark();
    await sync('12:00');
    expect(rows()).toEqual([{ value: 'server', status: 'synced' }]);
  });
});

describe('the last-sync times', () => {
  it('shows when the sync finished, while the next one fetches from 5 minutes before its start', async () => {
    dynamics.duringFetch = { kind: 'contact', run: () => clock('10:04') };
    await sync('10:02');
    expect(await getAppSetting('last_d365_sync')).toBe(iso('09:57'));
    expect((await getLastSyncTimes()).d365).toBe(iso('10:04'));
    expect(useSyncStore.getState().lastD365SyncAt).toBe(iso('10:04'));
  });

  it('shows the stored time on an install that has not synced since the update', async () => {
    expect((await getLastSyncTimes()).d365).toBe(iso('09:30'));
  });

  it('shows no time once the watermark is reset', async () => {
    await sync('10:02');
    await setAppSetting('last_d365_sync', '');
    expect((await getLastSyncTimes()).d365).toBeNull();
  });

  it('stay the same when a sync fails', async () => {
    await sync('10:02');
    dynamics.failsFetch = true;
    await sync('10:32');
    expect(await getAppSetting('last_d365_sync')).toBe(iso('09:57'));
    expect((await getLastSyncTimes()).d365).toBe(iso('10:02'));
  });
});

it('notifies once about a tag, also when the activity is fetched again', async () => {
  dynamics.records = [
    { kind: 'activity', record: activity('tagged', { description: '<p>@Dylan Hias</p>', updatedAt: iso('10:00') }) },
  ];
  await sync('10:02');
  await sync('10:03');
  expect(notify).toHaveBeenCalledTimes(1);
  expect(sqlite.prepare('SELECT id FROM notifications').all()).toHaveLength(1);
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
