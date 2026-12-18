import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Activity, Contact, FollowUp, Opportunity } from '@/types/entities';

/** The real sync, adapter, schema and queries on an in-memory SQLite; only the HTTP side of Dynamics is fake. */
interface Sqlite {
  exec(sql: string): void;
  prepare(sql: string): {
    run(...params: unknown[]): { changes: number; lastInsertRowid: number };
    all(...params: unknown[]): Record<string, unknown>[];
  };
}
type Fields = Record<string, unknown>;
interface Request {
  method: string;
  path: string;
  body: Fields;
}

const { DatabaseSync } = process.getBuiltinModule('node:sqlite' as 'node:fs') as unknown as {
  DatabaseSync: new (path: string) => Sqlite;
};
const sqlite = new DatabaseSync(':memory:');
const numbered = (sql: string) => sql.replace(/\$(\d+)/g, '?$1');
const beforeWrite = vi.hoisted(() => ({ run: null as null | ((sql: string) => void) }));

vi.mock('@tauri-apps/plugin-sql', () => ({
  default: {
    load: async () => ({
      execute: async (sql: string, params: unknown[] = []) => {
        if (params.includes(undefined)) throw new Error(`undefined bound in ${sql}`);
        beforeWrite.run?.(sql);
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
  fetchD365TeamUserIds: async () => new Set(['owner']),
  fetchCloudBeluxSalesUsers: async () => [],
  fetchCloudBeluxSalesUserIds: async () => new Set(),
  fetchBelgiumTeamUsers: async () => [],
}));

import { createFollowUp } from '@/__tests__/mocks/factories';
import { initDb } from '@/lib/db/client';
import { deleteFollowUp, insertFollowUp, completeFollowUp, queryAllFollowUps, updateFollowUp } from '@/lib/db/queries/followups';
import { deleteActivity, queryAllActivities, updateActivity } from '@/lib/db/queries/activities';
import { deleteContact, queryAllContacts, upsertContact } from '@/lib/db/queries/contacts';
import { deleteOpportunity, queryAllOpportunities, updateOpportunity } from '@/lib/db/queries/opportunities';
import { directPushActivity, directPushContact, directPushFollowUp, directPushOpportunity } from '@/lib/sync/directPushService';
import { onlyChanges } from '@/lib/sync/onlyChanges';
import { runFullSync } from '@/lib/sync/syncService';
import { useSyncStore } from '@/store/syncStore';

const ID = '11111111-1111-1111-1111-111111111111';
const iso = (time: string) => `2026-12-18T${time}:00.000Z`;
const clock = (time: string) => vi.setSystemTime(new Date(iso(time)));
const ACCOUNT = 'nav_im360_account@odata.bind';
const times = { createdon: '2026-12-18T08:00:00Z', modifiedon: '2026-12-18T10:00:00Z' };

interface Scenario {
  kind: string;
  table: string;
  entitySet: string;
  record: Fields;
  /** The field I edit and the one a colleague edits: in Dynamics, and in the local table. */
  mine: { remote: string; column: string };
  theirs: { remote: string; column: string };
  edit: (value: string) => Promise<void>;
  push: () => Promise<unknown>;
  /** Sent along with every update. */
  always: Fields;
}

const activity = async () => (await queryAllActivities())[0];
const followUp = async () => (await queryAllFollowUps())[0];
const contact = async () => (await queryAllContacts())[0];
const opportunity = async () => (await queryAllOpportunities())[0];
const editActivity = async (change: Partial<Activity>) => updateActivity({ ...(await activity()), ...change });
const editFollowUp = async (change: Partial<FollowUp>) => updateFollowUp({ ...(await followUp()), ...change });
const editOpportunity = async (change: Partial<Opportunity>) => updateOpportunity({ ...(await opportunity()), ...change });
const editContact = async (change: Partial<Contact>) =>
  upsertContact({ ...(await contact()), syncStatus: 'pending', updatedAt: new Date().toISOString(), ...change });

const meeting: Scenario = {
  kind: 'activity', table: 'activities', entitySet: 'appointments',
  record: {
    activityid: ID, subject: 'server', description: 'old', im360_appointmenttype: 0, _im360_account_value: 'c1',
    _im360_contact_value: null, _ownerid_value: 'owner', scheduledstart: '2026-12-20T09:00:30Z', scheduledend: '2026-12-20T10:00:30Z',
    statecode: 0, ...times,
  },
  mine: { remote: 'subject', column: 'subject' },
  theirs: { remote: 'description', column: 'description' },
  edit: (subject) => editActivity({ subject }),
  push: async () => directPushActivity(await activity()),
  always: { [ACCOUNT]: '/accounts(c1)' },
};
const task: Scenario = {
  kind: 'follow-up', table: 'follow_ups', entitySet: 'tasks',
  record: {
    activityid: ID, subject: 'server', description: 'old', _regardingobjectid_value: 'c1', _ownerid_value: 'owner',
    scheduledend: '2026-12-30T00:00:00Z', statecode: 0, actualend: null, im360_completedon: null, ...times,
  },
  mine: { remote: 'subject', column: 'title' },
  theirs: { remote: 'description', column: 'description' },
  edit: (title) => editFollowUp({ title }),
  push: async () => directPushFollowUp(await followUp()),
  always: { [ACCOUNT]: '/accounts(c1)' },
};
const person: Scenario = {
  kind: 'contact', table: 'contacts', entitySet: 'contacts',
  record: {
    contactid: ID, _parentcustomerid_value: 'c1', firstname: 'Ann', lastname: 'Peeters', jobtitle: null, im360_jobfunctions: 'server',
    emailaddress1: 'ann@x.be', telephone1: '1', mobilephone: null, im360_cloudcontact: null, ...times,
  },
  mine: { remote: 'im360_jobfunctions', column: 'job_title' },
  theirs: { remote: 'mobilephone', column: 'mobile' },
  edit: (jobTitle) => editContact({ jobTitle }),
  push: async () => directPushContact(await contact()),
  always: {},
};
const deal: Scenario = {
  kind: 'opportunity', table: 'opportunities', entitySet: 'opportunities',
  record: {
    opportunityid: ID, name: 'server', statecode: 0, customerneed: null, closeprobability: 5, estimatedvalue: 0.1 + 0.2,
    im360_multivendoropportunity: false, estimatedclosedate: '2027-01-31', _parentaccountid_value: 'c1',
    _ownerid_value: 'owner', _im360_secondaryowner_value: null, ...times,
  },
  mine: { remote: 'name', column: 'subject' },
  theirs: { remote: 'customerneed', column: 'customer_need' },
  edit: (subject) => editOpportunity({ subject }),
  push: async () => directPushOpportunity(await opportunity()),
  always: {},
};
const scenarios = [meeting, task, person, deal];

let server: { entitySet: string; record: Fields } | null;
let requests: Request[];
let rejects: boolean;
/** Runs while a change is on its way to Dynamics. */
let duringPush: (() => Promise<void>) | null;

const modified = () => new Date().toISOString();
const colleague = (change: Fields, time: string) => {
  if (server) server.record = { ...server.record, ...change, modifiedon: iso(time) };
};
/** What Dynamics stores for a request body: lookups come back as ids. */
const stored = (body: Fields): Fields =>
  Object.fromEntries(Object.entries(body).map(([key, value]) => {
    if (!key.endsWith('@odata.bind')) return [key, value];
    const name = key.replace('@odata.bind', '').replace(/^nav_/, '').replace(/_account$/, (s) => (key.startsWith('nav_') ? s : '')).toLowerCase();
    return [`_${name}_value`, typeof value === 'string' ? value.slice(value.indexOf('(') + 1, -1) : null];
  }));

const fakeHttp = async (url: string, init?: RequestInit): Promise<Response> => {
  const method = init?.method ?? 'GET';
  const path = decodeURIComponent(url).split('/api/data/v9.2/')[1];
  const json = (value: unknown) => new Response(JSON.stringify(value));
  if (path === 'WhoAmI') return json({ UserId: 'me' });
  if (path.startsWith('EntityDefinitions') && path.includes('ManyToOne')) {
    const attribute = /ReferencingAttribute eq '(\w+)'/.exec(path)?.[1];
    return json({ value: [{ ReferencingEntityNavigationPropertyName: `nav_${attribute}` }] });
  }
  if (method === 'GET') {
    if (server && path.startsWith(`${server.entitySet}(${ID})`)) return json(server.record);
    if (!server || !path.startsWith(`${server.entitySet}?`)) return json({ value: [], Options: [] });
    const since = /modifiedon gt ([^\s)]+)/.exec(path)?.[1];
    const found = !since || Date.parse(String(server.record.modifiedon)) > Date.parse(since) || path.includes(` eq ${ID}`);
    return json({ value: found ? [server.record] : [] });
  }
  if (method === 'DELETE') {
    server = null;
    return new Response(null, { status: 204 });
  }
  const body = JSON.parse(String(init?.body)) as Fields;
  requests.push({ method, path, body });
  await duringPush?.();
  if (rejects) return new Response('refused', { status: 400 });
  if (path === 'WinOpportunity') {
    colleague({ statecode: 1 }, '10:00');
    if (server) server.record.modifiedon = modified();
    return new Response(null, { status: 204 });
  }
  const entitySet = path.split('(')[0];
  if (!server) {
    if (new Headers(init?.headers).get('If-Match') === '*') return new Response('Does Not Exist', { status: 404 });
    server = { entitySet, record: { ...task.record } };
  }
  server.record = { ...server.record, ...stored(body), modifiedon: modified() };
  return new Response(null, { status: 204, headers: { 'OData-EntityId': `https://d365.example.com/${entitySet}(${ID})` } });
};

const sync = async (time: string) => {
  clock(time);
  await runFullSync('tok', { d365: true, powerBi: false, pushPending: true });
};
const row = (table: string) => sqlite.prepare(`SELECT * FROM ${table}`).all()[0];
const statusOf = (table: string) => row(table).sync_status;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  clock('09:00');
  for (const method of ['log', 'error', 'warn', 'time', 'timeEnd'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
  await initDb();
  sqlite.exec(`DELETE FROM activities; DELETE FROM follow_ups; DELETE FROM contacts; DELETE FROM opportunities; DELETE FROM customers; DELETE FROM pending_deletes; DELETE FROM sync_records;
    INSERT INTO customers (id, name, synced_at) VALUES ('c1', 'Acme', '2026-01-01');
    INSERT OR REPLACE INTO app_settings (key, value) VALUES ('mentions_initialized', '1');
    UPDATE app_settings SET value = '${iso('09:30')}' WHERE key = 'last_d365_sync'`);
  vi.stubEnv('NEXT_PUBLIC_D365_BASE_URL', 'https://d365.example.com');
  vi.stubGlobal('fetch', fakeHttp);
  requests = [];
  rejects = false;
  duringPush = null;
  beforeWrite.run = null;
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Pulled at 10:02, edited at 10:10, refused at 10:12; the server is otherwise untouched. */
const pulled = async (s: Scenario) => {
  server = { entitySet: s.entitySet, record: { ...s.record } };
  await sync('10:02');
  expect(row(s.table)[s.mine.column]).toBe('server');
  clock('10:10');
};
const refused = async (s: Scenario, value = 'my edit') => {
  await pulled(s);
  await s.edit(value);
  rejects = true;
  await sync('10:12');
  expect(statusOf(s.table)).toBe('error');
  rejects = false;
  requests = [];
};
const resend = async (s: Scenario, via: 'the direct push' | 'the sync') => {
  if (via === 'the sync') await sync('10:41');
  else await s.push();
};

describe.each(scenarios)('sending a changed $kind', (s) => {
  const { table, mine, theirs, always } = s;
  const both = () => [server?.record[mine.remote], server?.record[theirs.remote]];
  const local = () => [row(table)[mine.column], row(table)[theirs.column]];

  it.each(['the direct push', 'the sync'] as const)('keeps what a colleague changed meanwhile, sent by %s', async (via) => {
    await refused(s);
    colleague({ [theirs.remote]: 'from colleague' }, '10:20');
    await sync('10:32');
    clock('10:40');
    await s.edit('my edit');
    if (statusOf(table) !== 'synced') await resend(s, via);
    expect(requests.map((r) => r.body)).toEqual([{ [mine.remote]: 'my edit', ...always }]);
    expect(both()).toEqual(['my edit', 'from colleague']);
    await sync('11:02');
    expect(local()).toEqual(['my edit', 'from colleague']);
    expect(statusOf(table)).toBe('synced');
  });

  it('lets my value win when a colleague changed the same field', async () => {
    await refused(s);
    colleague({ [mine.remote]: 'from colleague' }, '10:20');
    clock('10:40');
    await s.edit('my edit');
    await s.push();
    expect(server?.record[mine.remote]).toBe('my edit');
  });

  it('compares with the first synced version after two unsent edits', async () => {
    await pulled(s);
    await s.edit('first');
    clock('10:11');
    await s.edit('second');
    colleague({ [theirs.remote]: 'from colleague' }, '10:11');
    await s.push();
    expect(requests.map((r) => r.body)).toEqual([{ [mine.remote]: 'second', ...always }]);
    expect(both()).toEqual(['second', 'from colleague']);
  });

  it('starts from the last sent version for the next edit, before and after the pull', async () => {
    await pulled(s);
    await s.edit('first');
    await s.push();
    requests = [];
    clock('10:14');
    await s.edit('second');
    await s.push();
    expect(requests.map((r) => r.body)).toEqual([{ [mine.remote]: 'second', ...always }]);
    colleague({ [mine.remote]: 'theirs' }, '10:20');
    await sync('10:32');
    expect(row(table)[mine.column]).toBe('theirs');
    requests = [];
    clock('10:40');
    await s.edit('third');
    await s.push();
    expect(requests.map((r) => r.body)).toEqual([{ [mine.remote]: 'third', ...always }]);
  });

  it('sends nothing when the edit was undone, and still brings in the change it had skipped', async () => {
    await refused(s);
    colleague({ [theirs.remote]: 'from colleague' }, '10:20');
    rejects = true;
    await sync('10:32');
    rejects = false;
    requests = [];
    clock('10:40');
    await s.edit('server');
    await s.push();
    expect(requests).toEqual([]);
    expect(statusOf(table)).toBe('synced');
    await sync('11:02');
    expect(local()).toEqual(['server', 'from colleague']);
    await sync('11:32');
    expect(row(table).synced_base).toBeNull();
  });

  it('keeps an edit saved while the previous one is on its way, and compares it with what was just sent', async () => {
    await pulled(s);
    await s.edit('first');
    duringPush = async () => {
      duringPush = null;
      clock('10:11');
      await s.edit('server'); // back to the pulled value: only a comparison with 'first' notices
    };
    await s.push();
    expect(statusOf(table)).toBe('pending');
    expect(server?.record[mine.remote]).toBe('first');
    requests = [];
    await sync('10:15');
    expect(requests.map((r) => r.body)).toEqual([{ [mine.remote]: 'server', ...always }]);
    expect(server?.record[mine.remote]).toBe('server');
    expect(statusOf(table)).toBe('synced');
  });

  it('does not let a pull overwrite an edit saved while it is being written', async () => {
    await pulled(s);
    colleague({ [theirs.remote]: 'from colleague' }, '10:20');
    const base = { ...row(table) };
    beforeWrite.run = (sql) => {
      if (!sql.includes(`INSERT INTO ${table}`)) return;
      beforeWrite.run = null;
      sqlite.exec(`UPDATE ${table} SET ${mine.column} = 'my edit', sync_status = 'pending', updated_at = '${iso('10:32')}'`);
    };
    rejects = true;
    await sync('10:32');
    expect(row(table)[mine.column]).toBe('my edit');
    expect(JSON.parse(String(row(table).synced_base))[theirs.column]).toEqual(base[theirs.column]);
  });

  it('is not given a base by pulls', async () => {
    await pulled(s);
    colleague({ [theirs.remote]: 'from colleague' }, '10:20');
    await sync('10:32');
    expect(row(table).synced_base).toBeNull();
  });

  it('sends everything when the last synced version is unknown', async () => {
    await refused(s);
    sqlite.exec(`UPDATE ${table} SET synced_base = NULL`);
    await s.push();
    expect(Object.keys(requests[0].body).length).toBeGreaterThan(s === deal ? 0 : 3);
    expect(statusOf(table)).toBe('synced');
  });
});

describe.each([meeting, task, person])('a $kind that is gone from Dynamics', (s) => {
  it('is sent in full, never as a record with only the changed field', async () => {
    await pulled(s);
    await s.edit('my edit');
    server = null;
    await s.push();
    expect(requests).toHaveLength(2);
    expect(Object.keys(requests[1].body).length).toBeGreaterThan(3);
  });
});

const loseAnswers = () =>
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const response = await fakeHttp(url, init);
    if (init?.method === 'PATCH') throw new TypeError('Failed to fetch');
    return response;
  });
const answerAgain = () => vi.stubGlobal('fetch', fakeHttp);

describe.each(scenarios)('a changed $kind whose push was not confirmed', (s) => {
  const { table, mine, theirs } = s;
  const values = () => [row(table)[mine.column], server?.record[mine.remote]];
  const lost = async (time: string, value: string) => {
    clock(time);
    await s.edit(value);
    loseAnswers();
    await s.push();
    answerAgain();
    expect(server?.record[mine.remote]).toBe(value);
    expect(statusOf(table)).not.toBe('synced');
    requests = [];
  };

  it('is put back when the edit is undone before the first answer', async () => {
    await pulled(s);
    await s.edit('first');
    let second: Promise<unknown> = Promise.resolve();
    duringPush = async () => {
      duringPush = null;
      clock('10:11');
      await s.edit('server');
      second = s.push(); // not awaited: it has to wait for this one
    };
    await s.push();
    await second;
    await sync('10:32');
    expect(values()).toEqual(['server', 'server']);
    expect(statusOf(table)).toBe('synced');
  });

  it('is put back when the edit is undone after a lost answer', async () => {
    await pulled(s);
    await lost('10:11', 'first');
    clock('10:20');
    await s.edit('server');
    await s.push();
    await sync('10:32');
    expect(values()).toEqual(['server', 'server']);
  });

  it('is put back after several lost answers, a refusal and a restart', async () => {
    await pulled(s);
    await lost('10:11', 'first');
    await lost('10:12', 'second');
    await initDb();
    clock('10:13');
    await s.edit('third');
    rejects = true;
    await s.push();
    rejects = false;
    clock('10:20');
    await s.edit('server');
    await s.push();
    expect(server?.record[mine.remote]).toBe('server');
    await sync('10:32');
    expect(values()).toEqual(['server', 'server']);
    expect(row(table).synced_base).toBeNull();
  });

  it('does not store the same attempt again at every sync', async () => {
    await pulled(s);
    await s.edit('first');
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') throw new TypeError('Failed to fetch');
      return fakeHttp(url, init);
    });
    await sync('10:32');
    const stored = row(table).synced_base;
    expect(stored).toContain('"first"');
    await sync('11:02');
    expect(row(table).synced_base).toBe(stored);
  });

  it('leaves the other fields alone when it is sent again', async () => {
    await pulled(s);
    await lost('10:11', 'first');
    colleague({ [theirs.remote]: 'from colleague' }, '10:15');
    clock('10:20');
    await s.edit('second');
    await s.push();
    expect(requests.map((r) => r.body)).toEqual([{ [mine.remote]: 'second', ...s.always }]);
    expect(server?.record[theirs.remote]).toBe('from colleague');
  });

  it('does not overwrite a colleague with an undone edit that Dynamics refused', async () => {
    await refused(s);
    colleague({ [mine.remote]: 'from colleague' }, '10:20');
    clock('10:40');
    await s.edit('server');
    await s.push();
    expect(requests).toEqual([]);
    await sync('11:02');
    expect(values()).toEqual(['from colleague', 'from colleague']);
  });

  it('is not held up forever by a push that never gets an answer', async () => {
    await pulled(s);
    await s.edit('first');
    const limit = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal);
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (init?.method !== 'PATCH') return fakeHttp(url, init);
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new DOMException('timed out', 'TimeoutError')));
      });
    });
    const first = s.push();
    await vi.waitFor(() => expect(row(table).synced_base).toContain('"first"'));
    clock('10:11');
    await s.edit('second');
    const second = s.push();
    await new Promise((resolve) => setTimeout(resolve, 20));
    answerAgain();
    timeout.mockRestore();
    limit.abort();
    expect((await first) ?? {}).not.toHaveProperty('remoteId');
    await second;
    expect(values()).toEqual(['second', 'second']);
    expect(statusOf(table)).toBe('synced');
  });
});

describe('the status of an activity or follow-up', () => {
  const states = () => requests.filter((r) => 'statecode' in r.body).map((r) => r.body.statecode);

  it('is not sent again with another change', async () => {
    await pulled({ ...meeting, record: { ...meeting.record, statecode: 1 } });
    colleague({ statecode: 0 }, '10:11');
    await meeting.edit('my edit');
    await meeting.push();
    expect(states()).toEqual([]);
    expect(server).not.toBeNull();
    expect(server?.record.statecode).not.toBe(1);
  });

  it('is sent when I changed it, after an update that carries the account', async () => {
    await pulled(meeting);
    await editActivity({ activityStatus: 'completed' });
    await meeting.push();
    expect(requests.map((r) => r.body)).toEqual([meeting.always, { statecode: 1, statuscode: 3 }]);
  });

  it('does not reopen a follow-up a colleague completed', async () => {
    await pulled(task);
    colleague({ statecode: 1 }, '10:11');
    await task.edit('my edit');
    await task.push();
    expect(states()).toEqual([]);
    expect(server?.record.statecode).toBe(1);
  });

  it('completes and reopens a follow-up', async () => {
    await pulled(task);
    await completeFollowUp(String(row('follow_ups').id));
    await task.push();
    clock('10:15');
    await editFollowUp({ completed: false, completedAt: null });
    await task.push();
    expect(states()).toEqual([1, 0]);
  });
});

describe('a status whose push was not confirmed', () => {
  const states = () => requests.filter((r) => 'statecode' in r.body).map((r) => r.body.statecode);

  it('is undone when the follow-up is reopened before the answer', async () => {
    await pulled(task);
    await completeFollowUp(String(row('follow_ups').id));
    let second: Promise<unknown> = Promise.resolve();
    duringPush = async () => {
      if (!('statecode' in requests[requests.length - 1].body)) return;
      duringPush = null;
      clock('10:11');
      await editFollowUp({ completed: false, completedAt: null });
      second = task.push();
    };
    await task.push();
    await second;
    expect(states()).toEqual([1, 0]);
    await sync('10:32');
    expect([row('follow_ups').completed, server?.record.statecode]).toEqual([0, 0]);
  });

  it('is undone when the follow-up is reopened after a lost answer', async () => {
    await pulled(task);
    await completeFollowUp(String(row('follow_ups').id));
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const response = await fakeHttp(url, init);
      if (String(init?.body).includes('statecode')) throw new TypeError('Failed to fetch');
      return response;
    });
    await task.push();
    answerAgain();
    expect(server?.record.statecode).toBe(1);
    clock('10:20');
    await editFollowUp({ completed: false, completedAt: null });
    await task.push();
    expect(server).not.toBeNull();
    expect(server?.record.statecode).not.toBe(1);
  });

  it.each([
    [task, 1, 1],
    [meeting, 1, 1],
    [meeting, 2, 2],
  ])('goes along when a closed record that is gone from Dynamics is sent in full (%#)', async (s, statecode, sent) => {
    await pulled({ ...s, record: { ...s.record, statecode } });
    await s.edit('my edit');
    server = null;
    await s.push();
    expect(states()).toEqual([sent]);
  });
});

describe('an appointment without a description', () => {
  it('does not replace the description a colleague added when I rename it', async () => {
    await pulled({ ...meeting, record: { ...meeting.record, description: null } });
    colleague({ description: 'from colleague' }, '10:11');
    await meeting.edit('my edit');
    await meeting.push();
    expect(server?.record.description).toBe('from colleague');
  });
});

describe('what the edit forms send along', () => {
  it('does not count times without seconds as a change', async () => {
    await pulled(meeting);
    await editActivity({ subject: 'my edit', startTime: '2026-12-20T09:00:00.000Z', occurredAt: '2026-12-20T10:00:00.000Z' });
    await meeting.push();
    expect(requests.map((r) => r.body)).toEqual([{ subject: 'my edit', ...meeting.always }]);
  });

  it('does not count an unset yes/no shown as "no" as a change', async () => {
    await pulled(person);
    colleague({ im360_cloudcontact: true }, '10:11');
    await editContact({ jobTitle: 'my edit', cloudContact: false });
    await person.push();
    expect(requests.map((r) => r.body)).toEqual([{ im360_jobfunctions: 'my edit' }]);
  });
});

describe('opportunities', () => {
  it('are sent again by the next sync without old values', async () => {
    await refused(deal);
    colleague({ estimatedvalue: 999, customerneed: 'from colleague' }, '10:20');
    await sync('10:32');
    expect(requests.map((r) => r.body)).toEqual([{ name: 'my edit' }]);
    expect(server?.record).toMatchObject({ name: 'my edit', estimatedvalue: 999, customerneed: 'from colleague' });
    await sync('10:45');
    expect(row('opportunities')).toMatchObject({ subject: 'my edit', estimated_revenue: 999, customer_need: 'from colleague' });
  });

  it('clear the secondary owner only when I cleared it', async () => {
    await refused(deal);
    colleague({ _im360_secondaryowner_value: 'u2' }, '10:20');
    await sync('10:32');
    expect(server?.record._im360_secondaryowner_value).toBe('u2');
    await sync('10:45');
    clock('10:50');
    await editOpportunity({ secondaryOwnerId: null, secondaryOwnerName: null });
    await deal.push();
    expect(server?.record._im360_secondaryowner_value).toBeNull();
  });

  it('are closed once, not again with a later change', async () => {
    await pulled(deal);
    await editOpportunity({ status: 'Won', actualRevenue: 10 });
    await deal.push();
    expect(requests.map((r) => r.path)).toEqual(['WinOpportunity']);
    await sync('10:15');
    colleague({ statecode: 0 }, '10:16');
    requests = [];
    clock('10:17');
    await deal.edit('my edit');
    await deal.push();
    expect(requests.map((r) => r.body)).toEqual([{ name: 'my edit' }]);
  });
});

it('does not count the digits SQLite drops from a stored number as a change', () => {
  expect(onlyChanges({ estimatedvalue: 0.1 + 0.2, margin: 5 }, [{ estimatedvalue: 0.3, margin: 4 }])).toEqual({ margin: 5 });
});

it('creates a new record once when it is saved twice quickly', async () => {
  server = null;
  await insertFollowUp(createFollowUp({ customerId: 'c1', title: 'new' }));
  const first = task.push();
  clock('09:01');
  await editFollowUp({ title: 'newer' });
  await Promise.all([first, task.push()]);
  expect(requests.map((r) => r.method).filter((m) => m === 'POST')).toHaveLength(1);
  expect(server).toMatchObject({ record: { subject: 'newer' } });
  expect(row('follow_ups')).toMatchObject({ sync_status: 'synced', remote_id: ID });
});

it('creates a new record with everything', async () => {
  server = null;
  await insertFollowUp(createFollowUp({ customerId: 'c1', title: 'new' }));
  await task.push();
  expect(requests).toEqual([expect.objectContaining({ method: 'POST', body: expect.objectContaining({ subject: 'new', description: '' }) })]);
  expect(row('follow_ups')).toMatchObject({ sync_status: 'synced', remote_id: ID });
});

describe.each(scenarios)('a $kind that the user deletes', (s) => {
  /** As the app does it: here, and in Dynamics when the id is known. */
  const remove = async () => {
    if (row(s.table).remote_id) server = null;
    const deletes: Record<string, (id: string) => Promise<unknown>> = {
      activities: deleteActivity, follow_ups: deleteFollowUp, contacts: deleteContact, opportunities: deleteOpportunity,
    };
    await deletes[s.table](String(row(s.table).id));
  };
  /** The statements of "Clear database" in the settings. */
  const clearDatabase = () => {
    for (const table of ['notifications', 'activities', 'follow_ups', 'contacts', 'opportunities', 'option_sets', 'sync_records', 'customers']) {
      sqlite.exec(`DELETE FROM ${table}`);
    }
  };
  const queuedDeletes = () => sqlite.prepare(`SELECT * FROM pending_deletes`).all();
  const neverSent = () => {
    sqlite.exec(`UPDATE ${s.table} SET remote_id = NULL, sync_status = 'pending'; UPDATE ${s.table} SET synced_base = NULL`);
    server = null;
  };
  /** Holds the next write, before or after Dynamics has handled it. */
  const hold = (when: 'before' | 'after') => {
    let answer: (error?: Error) => void = () => {};
    let held = false;
    const reached = new Promise<void>((arrived) => {
      const gate = new Promise<void>((resolve, reject) => { answer = (error) => (error ? reject(error) : resolve()); });
      vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
        if (held || !init?.method || init.method === 'GET') return fakeHttp(url, init);
        held = true;
        const response = when === 'after' ? await fakeHttp(url, init) : null;
        arrived();
        await gate;
        return response ?? fakeHttp(url, init);
      });
    });
    return { reached, answer: (error?: Error) => answer(error) };
  };
  const nothing = s === person ? null : { deleted: true };
  /** Dynamics deactivates a contact instead of deleting it. */
  const expectGone = () => {
    if (s === person && server) expect(server.record.statecode).toBe(1);
    else expect(server).toBeNull();
    expect(queuedDeletes()).toEqual([]);
  };

  it.each([['succeeds', undefined], ['fails', new TypeError('Failed to fetch')]])(
    'stays deleted when another save was waiting and the first %s', async (_name, error) => {
      await pulled(s);
      await s.edit('first');
      const held = hold('after');
      const first = s.push();
      await held.reached;
      clock('10:11');
      await s.edit('second');
      const second = s.push();
      await new Promise((r) => setTimeout(r, 10));
      await remove();
      held.answer(error);
      expect(await Promise.all([first, second])).toEqual([nothing, nothing]);
      expect(requests).toHaveLength(1);
      expect(server).toBeNull();
    });

  it('is also removed from Dynamics when it was being created there', async () => {
    await pulled(s);
    neverSent();
    const held = hold('after');
    const first = s.push();
    await held.reached;
    const second = s.push();
    await new Promise((r) => setTimeout(r, 10));
    await remove();
    held.answer();
    expect(await Promise.all([first, second])).toEqual([nothing, nothing]);
    expect(requests.map((r) => r.method)).toEqual(['POST']);
    expect(queuedDeletes()).toEqual([expect.objectContaining({ remote_id: ID })]);
    await sync('10:32');
    expectGone();
    expect(sqlite.prepare(`SELECT * FROM ${s.table}`).all()).toEqual([]);
  });

  it('is also removed from Dynamics when an update on its way made it again', async () => {
    await pulled(s);
    await s.edit('first');
    const held = hold('before');
    const push = s.push();
    await held.reached;
    await remove();
    held.answer();
    expect(await push).toEqual(nothing);
    await sync('10:32');
    expectGone();
  });

  it.each([
    ['an existing', false, 'succeeds', undefined],
    ['an existing', false, 'fails', new TypeError('Failed to fetch')],
    ['a new', true, 'succeeds', undefined],
    ['a new', true, 'fails', new TypeError('Failed to fetch')],
  ])('is not what happens to %s record when the database is cleared (new: %s) and its push %s', async (_kind, isNew, _result, error) => {
    await pulled(s);
    await s.edit('first');
    if (isNew) neverSent();
    const held = hold('after');
    const push = s.push();
    await held.reached;
    const waiting = s.push();
    await new Promise((r) => setTimeout(r, 10));
    clearDatabase();
    held.answer(error);
    expect(await Promise.all([push, waiting])).toEqual([nothing, nothing]);
    expect(queuedDeletes()).toEqual([]);
    expect(requests).toHaveLength(1);
    await sync('10:32');
    expect(server).not.toBeNull();
    expect(server?.record.statecode).not.toBe(1);
  });

  it('is forgotten when the record is back and the database is cleared later', async () => {
    await pulled(s);
    sqlite.exec(`CREATE TEMP TABLE copy AS SELECT * FROM ${s.table}`);
    await remove();
    sqlite.exec(`INSERT INTO ${s.table} SELECT * FROM copy; DROP TABLE copy`); // a contact is pulled again under the same id
    server = { entitySet: s.entitySet, record: { ...s.record } };
    await s.edit('first');
    const held = hold('after');
    const push = s.push();
    await held.reached;
    clearDatabase();
    held.answer();
    expect(await push).toEqual(nothing);
    expect(queuedDeletes()).toEqual([]);
  });

  it('is not an error in the sync', async () => {
    await pulled(s);
    await s.edit('first');
    const held = hold('before');
    const failed = held.reached.then(async () => {
      await remove();
      held.answer(new TypeError('Failed to fetch'));
    });
    await sync('10:32');
    await failed;
    expect(useSyncStore.getState().syncErrors).toEqual([]);
    expect(sqlite.prepare(`SELECT * FROM sync_records WHERE status NOT IN ('success')`).all()).toEqual([]);
  });
});

it('the sync goes on with the next record after a deleted one', async () => {
  server = null;
  await insertFollowUp(createFollowUp({ id: 'f1', customerId: 'c1', title: 'one', createdAt: iso('08:00') }));
  await insertFollowUp(createFollowUp({ id: 'f2', customerId: 'c1', title: 'two', createdAt: iso('08:01') }));
  await insertFollowUp(createFollowUp({ id: 'f3', customerId: 'c1', title: 'three', createdAt: iso('08:02') }));
  duringPush = async () => {
    duringPush = null;
    await deleteFollowUp('f1');
    await deleteFollowUp('f2');
  };
  await sync('10:02');
  expect(requests.map((r) => r.body.subject)).toEqual(['one', 'three']);
  expect(useSyncStore.getState().syncErrors).toEqual([]);
});

describe('a database of the previous version', () => {
  const tables = scenarios.map((s) => s.table);
  const previousVersion = () => {
    for (const table of tables) {
      sqlite.exec(`DROP TRIGGER IF EXISTS trg_${table}_synced_base`);
      sqlite.exec(`ALTER TABLE ${table} DROP COLUMN synced_base`);
    }
    sqlite.exec(`UPDATE app_settings SET value = '56' WHERE key = 'schema_version'`);
  };

  it.each(scenarios)('keeps its rows and remembers the next edit of a $kind', async (s) => {
    await pulled(s);
    previousVersion();
    const before = { ...row(s.table) };
    await initDb();
    await initDb();
    expect(row(s.table)).toEqual({ ...before, synced_base: null });
    await s.edit('my edit');
    const { synced_base, ...now } = row(s.table);
    expect(now.sync_status).toBe('pending');
    expect(JSON.parse(String(synced_base))).toEqual({ ...before, ...(s === deal && { estimated_revenue: expect.closeTo(0.3, 10) as number }) });
  });

  it.each(scenarios)('sends an unsent $kind in full, as before', async (s) => {
    await pulled(s);
    await s.edit('my edit');
    previousVersion();
    await initDb();
    clock('10:15');
    await s.edit('my second edit');
    expect(row(s.table).synced_base).toBeNull();
    colleague({ [s.theirs.remote]: 'from colleague' }, '10:16');
    await s.push();
    expect(server?.record[s.mine.remote]).toBe('my second edit');
    // an opportunity leaves out what is empty, and what Dynamics already has
    expect(Object.keys(requests[0].body).length).toBeGreaterThan(s === deal ? 0 : 3);
    expect(statusOf(s.table)).toBe('synced');
  });

  it('fits the number of arguments the SQLite of the app accepts', () => {
    for (const table of tables) {
      const columns = sqlite.prepare(`PRAGMA table_info(${table})`).all().length;
      expect((columns - 1) * 2).toBeLessThanOrEqual(127);
    }
  });
});
