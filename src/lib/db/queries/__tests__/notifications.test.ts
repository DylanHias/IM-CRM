import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const select = vi.fn();
const execute = vi.fn();

vi.mock('@/lib/db/client', () => ({
  getDb: vi.fn(async () => ({ select, execute })),
}));

import {
  insertNotificationIfAbsent,
  markAllNotificationsRead,
  markNotificationRead,
  queryLocalMentionTexts,
  queryNotificationRecord,
  queryRecentNotifications,
  queryRecordsByRemoteId,
  queryUnreadNotificationCount,
  type AppNotification,
} from '@/lib/db/queries/notifications';

const notification: AppNotification = {
  id: 'v-id',
  entityType: 'opportunity',
  entityId: 'v-entity',
  customerId: 'v-customer',
  title: 'v-title',
  snippet: 'v-snippet',
  authorId: 'v-author',
  authorName: 'v-name',
  createdAt: 'v-created',
  readAt: 'v-read',
};

describe('notifications', () => {
  beforeEach(() => {
    select.mockReset().mockResolvedValue([]);
    execute.mockReset().mockResolvedValue({ rowsAffected: 1 });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('binds every column to its own value', async () => {
    await insertNotificationIfAbsent(notification);
    const [sql, params] = execute.mock.calls[0] as [string, unknown[]];
    const m = /INSERT OR IGNORE INTO notifications\s*\(([^)]+)\)\s*VALUES\s*\(([^)]+)\)/.exec(sql);
    const list = (s: string | undefined) => (s ?? '').split(',').map((x) => x.trim());
    const placeholders = list(m?.[2]);
    const bound = Object.fromEntries(
      list(m?.[1]).map((col, i) => [col, params[Number(placeholders[i].slice(1)) - 1]]),
    );
    expect(bound).toEqual({
      id: 'v-id',
      entity_type: 'opportunity',
      entity_id: 'v-entity',
      customer_id: 'v-customer',
      title: 'v-title',
      snippet: 'v-snippet',
      author_id: 'v-author',
      author_name: 'v-name',
      created_at: 'v-created',
      read_at: 'v-read',
    });
    expect(params).toHaveLength(10);
  });

  it('tells whether a row was added', async () => {
    expect(await insertNotificationIfAbsent(notification)).toBe(true);
    execute.mockResolvedValueOnce({ rowsAffected: 0 });
    expect(await insertNotificationIfAbsent(notification)).toBe(false);
  });

  it('maps rows, newest first, 30 by default', async () => {
    select.mockResolvedValueOnce([
      {
        id: 'v-id', entity_type: 'opportunity', entity_id: 'v-entity', customer_id: 'v-customer', title: 'v-title',
        snippet: 'v-snippet', author_id: 'v-author', author_name: 'v-name', created_at: 'v-created', read_at: 'v-read',
      },
    ]);
    expect(await queryRecentNotifications()).toEqual([notification]);
    const [sql, params] = select.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('ORDER BY created_at DESC');
    expect(params).toEqual([expect.any(String), 30]);
  });

  it('counts unread', async () => {
    select.mockResolvedValueOnce([{ count: 4 }]);
    expect(await queryUnreadNotificationCount()).toBe(4);
    expect(select.mock.calls[0][0]).toContain('read_at IS NULL');
  });

  it('marks one or all as read, keeping earlier read times', async () => {
    await markNotificationRead('n1');
    await markAllNotificationsRead();
    const [one, all] = execute.mock.calls as [string, unknown[]][];
    expect(one[0]).toMatch(/SET read_at = \$1 WHERE id = \$2 AND read_at IS NULL/);
    expect(one[1]).toEqual([expect.any(String), 'n1']);
    expect(all[0]).toMatch(/SET read_at = \$1 WHERE read_at IS NULL/);
    expect(all[1]).toEqual([expect.any(String)]);
  });

  it('leaves rows older than 90 days out of the list and the count', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-18T12:00:00.000Z'));
    await queryRecentNotifications();
    await queryUnreadNotificationCount();
    for (const [sql, params] of select.mock.calls as [string, unknown[]][]) {
      expect(sql).toContain('created_at >= $1');
      expect(params[0]).toBe('2026-09-19T12:00:00.000Z');
    }
  });

  it('reads the local texts of both kinds of record', async () => {
    select
      .mockResolvedValueOnce([{ id: 'a1', type: 'call', text: '@x', customer_id: 'c1', customer_name: 'Acme' }])
      .mockResolvedValueOnce([{ id: 'o1', type: null, text: '@y', customer_id: 'c2', customer_name: null }]);
    expect(await queryLocalMentionTexts()).toEqual([
      { entityType: 'activity', id: 'a1', activityType: 'call', text: '@x', customerId: 'c1', customerName: 'Acme' },
      { entityType: 'opportunity', id: 'o1', activityType: null, text: '@y', customerId: 'c2', customerName: null },
    ]);
  });

  it('finds the customer of a tagged record, or null when the record is gone', async () => {
    select.mockResolvedValueOnce([{ customer_id: 'c1' }]);
    expect(await queryNotificationRecord('opportunity', 'o1')).toEqual({ customerId: 'c1' });
    expect(select.mock.calls[0][0]).toContain('FROM opportunities WHERE id = $1');
    expect(select.mock.calls[0][1]).toEqual(['o1']);
    expect(await queryNotificationRecord('activity', 'a1')).toBeNull();
    expect(select.mock.calls[1][0]).toContain('FROM activities WHERE id = $1');
  });

  describe('queryRecordsByRemoteId', () => {
    it('returns local id and customer per remote id', async () => {
      select.mockResolvedValueOnce([{ id: 'a1', remote_id: 'r1', customer_id: 'c1', customer_name: 'Acme' }]);
      const map = await queryRecordsByRemoteId('activity', ['r1', 'r2']);
      expect(Array.from(map.entries())).toEqual([['r1', { id: 'a1', customerId: 'c1', customerName: 'Acme' }]]);
      expect(select.mock.calls[0][0]).toContain('FROM activities');
      expect(select.mock.calls[0][0]).toContain('IN ($1,$2)');
      expect(select.mock.calls[0][1]).toEqual(['r1', 'r2']);
    });

    it('stays under the parameter limit', async () => {
      const ids = Array.from({ length: 1200 }, (_, i) => `r${i}`);
      await queryRecordsByRemoteId('opportunity', ids);
      expect(select.mock.calls[0][0]).toContain('FROM opportunities');
      expect(select.mock.calls.flatMap((c) => c[1] as string[])).toEqual(ids);
      for (const [, params] of select.mock.calls as [string, unknown[]][]) expect(params.length).toBeLessThanOrEqual(999);
    });

    it('asks nothing for an empty list', async () => {
      expect((await queryRecordsByRemoteId('activity', [])).size).toBe(0);
      expect(select).not.toHaveBeenCalled();
    });
  });
});
