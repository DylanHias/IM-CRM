import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { MentionColleague } from '@/lib/mentions/mentionText';

/** The real schema and queries on an in-memory SQLite. */
interface Sqlite {
  exec(sql: string): void;
  prepare(sql: string): {
    run(...params: unknown[]): { changes: number };
    all(...params: unknown[]): Record<string, unknown>[];
  };
}
const { DatabaseSync } = process.getBuiltinModule('node:sqlite' as 'node:fs') as unknown as {
  DatabaseSync: new (path: string) => Sqlite;
};
const sqlite = new DatabaseSync(':memory:');
const numbered = (sql: string) => sql.replace(/\$(\d+)/g, '?$1');
const notify = vi.fn();
const dylan: MentionColleague = { id: 'me', name: 'Dylan Hias', email: null };

vi.mock('@tauri-apps/plugin-sql', () => ({
  default: {
    load: async () => ({
      execute: async (sql: string, params: unknown[] = []) => ({
        rowsAffected: Number(sqlite.prepare(numbered(sql)).run(...params).changes),
      }),
      select: async (sql: string, params: unknown[] = []) => sqlite.prepare(numbered(sql)).all(...params),
    }),
  },
}));
vi.mock('@/lib/utils/offlineUtils', () => ({ isTauriApp: () => true }));
vi.mock('@/hooks/useColleagues', () => ({ getColleagues: async () => [dylan] }));
vi.mock('@/lib/notify', () => ({ notify: (...a: unknown[]) => notify(...a) }));

import { createActivity, createOpportunity } from '@/__tests__/mocks/factories';
import { initDb } from '@/lib/db/client';
import { bulkUpsertActivities, preloadActivityState } from '@/lib/db/queries/activities';
import { bulkUpsertOpportunities } from '@/lib/db/queries/opportunities';
import {
  hideNotification,
  markAllNotificationsRead,
  markNotificationRead,
  queryRecentNotifications,
  queryUnreadNotificationCount,
} from '@/lib/db/queries/notifications';
import { scanMentionsAfterPull } from '@/lib/mentions/scanMentions';
import { useSyncStore } from '@/store/syncStore';
import type { Activity } from '@/types/entities';

const customers = new Set(['c1']);
const by = (id: string, name: string) => ({ modifiedById: id, modifiedByName: name });
const tagged = (editor: object, over: Partial<Activity> = {}) =>
  createActivity({ remoteId: 'r1', customerId: 'c1', description: '<p>@Dylan Hias</p>', ...editor, ...over });

/** What a pull does: write the records, then scan them. */
async function pull(activities: Activity[], first = false) {
  await bulkUpsertActivities(activities, customers, new Set(), await preloadActivityState());
  return scanMentionsAfterPull({ activities, opportunities: [], silent: first, includeLocal: first });
}

describe('mention notifications on a real database', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    notify.mockReset();
    useSyncStore.setState({ callerD365UserId: 'me' });
    await initDb();
    sqlite.exec(`DELETE FROM notifications; DELETE FROM activities; DELETE FROM opportunities; DELETE FROM customers;
      INSERT INTO customers (id, name, synced_at) VALUES ('c1', 'Acme', '2026-01-01')`);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('marks one or all read, and a removed one stays away when its record changes again', async () => {
    const tom = by('tom', 'Tom Stevens');
    const later = { ...by('tom', 'Tom Stevens'), updatedAt: '2030-01-01T00:00:00Z' };
    await pull([tagged(tom), tagged(tom, { remoteId: 'r2' }), tagged(tom, { remoteId: 'r3' })]);
    expect(await queryUnreadNotificationCount()).toBe(3);
    const [a, b] = await queryRecentNotifications();

    await markNotificationRead(a.id);
    expect(await queryUnreadNotificationCount()).toBe(2);

    await hideNotification(b.id);
    expect((await queryRecentNotifications()).map((n) => n.id)).not.toContain(b.id);
    expect(await queryUnreadNotificationCount()).toBe(1);
    expect(await pull(['r1', 'r2', 'r3'].map((remoteId) => tagged(later, { remoteId })))).toBe(0);
    expect(await queryRecentNotifications()).toHaveLength(2);

    await markAllNotificationsRead();
    expect(await queryUnreadNotificationCount()).toBe(0);
  });

  it('the first scan stores older local records as read, so a later edit stays quiet', async () => {
    const old = tagged(by('tom', 'Tom Stevens'));
    await bulkUpsertActivities([old, tagged({}, { remoteId: 'r2', description: '<p>a&nbsp;b</p>' })], customers, new Set(), new Map());
    const need = createOpportunity({ remoteId: 'o1', customerId: 'c1', customerNeed: 'ask @Dylan Hias' });
    await bulkUpsertOpportunities([need], customers, new Set(), new Map());

    expect(await pull([], true)).toBe(2);
    const stored = await queryRecentNotifications();
    expect(stored.map((n) => [n.entityId, n.title]).sort()).toEqual(
      [[old.id, 'Meeting · Acme'], [need.id, 'Opportunity · Acme']].sort(),
    );
    for (const n of stored) expect(n).toMatchObject({ authorId: null, authorName: null, readAt: expect.any(String) });

    expect(await pull([tagged(by('anna', 'Anna Peeters'))])).toBe(0);
    expect(notify).not.toHaveBeenCalled();
    expect(await queryUnreadNotificationCount()).toBe(0);
  });

  it('never toasts a record I edited before I first saw the tag', async () => {
    await pull([tagged(by('me', 'Dylan Hias'))]);
    await pull([tagged(by('anna', 'Anna Peeters'))]);
    expect(notify).not.toHaveBeenCalled();
    expect(await queryUnreadNotificationCount()).toBe(0);
  });

  it('remembers a record whose notification is too old to show', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-09-01T12:00:00.000Z') });
    expect(await pull([tagged(by('tom', 'Tom Stevens'))])).toBe(1);
    expect(await queryUnreadNotificationCount()).toBe(1);
    notify.mockReset();

    vi.setSystemTime(new Date('2026-12-10T12:00:00.000Z')); // 100 days later
    expect(await queryRecentNotifications()).toEqual([]);
    expect(await queryUnreadNotificationCount()).toBe(0);
    expect(await pull([tagged(by('anna', 'Anna Peeters'))])).toBe(0);
    expect(notify).not.toHaveBeenCalled();
    expect(sqlite.prepare('SELECT id FROM notifications').all()).toHaveLength(1);
  });
});
