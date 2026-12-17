import { describe, it, expect, vi, beforeEach } from 'vitest';

const select = vi.fn();
const execute = vi.fn();

vi.mock('@/lib/db/client', () => ({
  getDb: vi.fn(async () => ({ select, execute })),
}));

import { queryColleaguePhotos, upsertColleaguePhoto } from '@/lib/db/queries/colleaguePhotos';

describe('colleaguePhotos', () => {
  beforeEach(() => {
    select.mockReset();
    execute.mockReset();
  });

  it('upserts on user_id with positional params', async () => {
    await upsertColleaguePhoto('u1', 'data:image/jpeg;base64,AAA', '2026-12-17T10:00:00Z');
    const [sql, params] = execute.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('INSERT INTO colleague_photos (user_id, photo, fetched_at) VALUES ($1, $2, $3)');
    expect(sql).toContain('ON CONFLICT(user_id) DO UPDATE');
    expect(params).toEqual(['u1', 'data:image/jpeg;base64,AAA', '2026-12-17T10:00:00Z']);
  });

  it('records a missing photo as null', async () => {
    await upsertColleaguePhoto('u2', null, '2026-12-17T10:00:00Z');
    expect((execute.mock.calls[0][1] as unknown[])[1]).toBeNull();
  });

  it('maps rows by user id', async () => {
    select.mockResolvedValueOnce([
      { user_id: 'u1', photo: 'data:x', fetched_at: 't1' },
      { user_id: 'u2', photo: null, fetched_at: 't2' },
    ]);
    const map = await queryColleaguePhotos();
    expect(map.get('u1')).toEqual({ photo: 'data:x', fetchedAt: 't1' });
    expect(map.get('u2')).toEqual({ photo: null, fetchedAt: 't2' });
  });
});
