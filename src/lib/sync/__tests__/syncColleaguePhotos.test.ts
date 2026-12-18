import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const queryUsers = vi.fn();
const queryPhotos = vi.fn();
const upsert = vi.fn();
const fetchPhoto = vi.fn();
const invalidate = vi.fn();

vi.mock('@/lib/db/queries/cloudBeluxUsers', () => ({
  queryAllCloudBeluxUsers: () => queryUsers(),
  replaceCloudBeluxUsers: vi.fn(),
}));
vi.mock('@/lib/db/queries/colleaguePhotos', () => ({
  queryColleaguePhotos: () => queryPhotos(),
  upsertColleaguePhoto: (...a: unknown[]) => upsert(...a),
}));
vi.mock('@/hooks/useColleagues', () => ({ invalidateColleagues: () => invalidate() }));
vi.mock('@/lib/utils/offlineUtils', () => ({ isTauriApp: () => true }));
vi.mock('@/lib/sync/d365Adapter', () => ({
  getD365Adapter: () => {
    throw new Error('no adapter in test');
  },
}));
vi.mock('@/lib/sync/d365UserAdapter', () => ({
  fetchD365TeamUserIds: vi.fn(),
  fetchCloudBeluxSalesUsers: vi.fn().mockResolvedValue([]),
  fetchCloudBeluxSalesUserIds: vi.fn(),
  fetchBelgiumTeamUsers: vi.fn().mockResolvedValue([]),
}));
vi.mock('@/lib/db/queries/belgiumTeamUsers', () => ({ replaceBelgiumTeamUsers: vi.fn() }));
vi.mock('@/lib/db/queries/sync', () => ({
  insertSyncRecord: vi.fn().mockResolvedValue(1),
  updateSyncRecord: vi.fn(),
  getAppSetting: vi.fn().mockResolvedValue(null),
  setAppSetting: vi.fn(),
  queryRecentSyncRecords: vi.fn().mockResolvedValue([]),
}));
vi.mock('@/lib/auth/graphApi', () => ({
  fetchUserPhoto: (email: string) => fetchPhoto(email),
}));

import { syncColleaguePhotos, runFullSync } from '@/lib/sync/syncService';

const user = (id: string, email: string | null) => ({ id, name: id, email, jobTitle: null });
const DAY = 24 * 60 * 60 * 1000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

describe('syncColleaguePhotos', () => {
  beforeEach(() => {
    queryUsers.mockReset();
    queryPhotos.mockReset();
    invalidate.mockReset();
    upsert.mockReset().mockResolvedValue(undefined);
    fetchPhoto.mockReset();
    queryPhotos.mockResolvedValue(new Map());
  });
  afterEach(() => vi.restoreAllMocks());

  it('fetches and stores a missing row', async () => {
    queryUsers.mockResolvedValue([user('u1', 'u1@x.com')]);
    fetchPhoto.mockResolvedValue('data:img');
    await syncColleaguePhotos();
    expect(fetchPhoto).toHaveBeenCalledWith('u1@x.com');
    expect(upsert).toHaveBeenCalledWith('u1', 'data:img', expect.any(String));
  });

  it('skips a fresh row and users without email', async () => {
    queryUsers.mockResolvedValue([user('u1', 'u1@x.com'), user('u2', null)]);
    queryPhotos.mockResolvedValue(new Map([['u1', { photo: 'p', fetchedAt: ago(DAY) }]]));
    await syncColleaguePhotos();
    expect(fetchPhoto).not.toHaveBeenCalled();
    expect(upsert).not.toHaveBeenCalled();
  });

  it('refetches a row older than 7 days', async () => {
    queryUsers.mockResolvedValue([user('u1', 'u1@x.com')]);
    queryPhotos.mockResolvedValue(new Map([['u1', { photo: 'old', fetchedAt: ago(8 * DAY) }]]));
    fetchPhoto.mockResolvedValue('new');
    await syncColleaguePhotos();
    expect(upsert).toHaveBeenCalledWith('u1', 'new', expect.any(String));
  });

  it('stores null for a 404 and nothing for an error', async () => {
    queryUsers.mockResolvedValue([user('u1', 'u1@x.com'), user('u2', 'u2@x.com')]);
    fetchPhoto.mockResolvedValueOnce(null).mockResolvedValueOnce('error');
    await syncColleaguePhotos();
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(upsert).toHaveBeenCalledWith('u1', null, expect.any(String));
  });

  it('keeps going when storing one photo fails, and never throws', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    queryUsers.mockResolvedValue([user('u1', 'u1@x.com'), user('u2', 'u2@x.com')]);
    fetchPhoto.mockResolvedValue('p');
    upsert.mockRejectedValueOnce(new Error('db')).mockResolvedValueOnce(undefined);
    await expect(syncColleaguePhotos()).resolves.toBeUndefined();
    expect(upsert).toHaveBeenCalledTimes(2);
    expect(err).toHaveBeenCalledWith(expect.stringContaining('[sync]'), expect.anything());
  });

  it('never throws when the user query fails', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    queryUsers.mockRejectedValue(new Error('db'));
    await expect(syncColleaguePhotos()).resolves.toBeUndefined();
    expect(err).toHaveBeenCalledWith(expect.stringContaining('[sync]'), expect.anything());
  });

  describe('error budget', () => {
    const many = () => queryUsers.mockResolvedValue(['1', '2', '3', '4', '5'].map((n) => user(`u${n}`, `u${n}@x.com`)));

    it('stops at once when nobody can be fetched, and logs one [sync] line', async () => {
      const err = vi.spyOn(console, 'error').mockImplementation(() => {});
      many();
      fetchPhoto.mockResolvedValue('blocked');
      await syncColleaguePhotos();
      expect(fetchPhoto).toHaveBeenCalledTimes(1);
      expect(err.mock.calls).toEqual([[expect.stringContaining('[sync] Colleague photo sync stopped early')]]);
    });

    it('gets past colleagues whose photo keeps failing, and logs who they are', async () => {
      const err = vi.spyOn(console, 'error').mockImplementation(() => {});
      many();
      fetchPhoto.mockImplementation(async (email: string) => (/^u[45]/.test(email) ? 'p' : 'error'));
      await syncColleaguePhotos();
      expect(upsert.mock.calls.map((c) => c[0])).toEqual(['u4', 'u5']);
      for (const id of ['u1', 'u2', 'u3']) expect(err).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`^\\[sync\\].*${id}`)));
    });

    it('does not stop when a success or 404 separates errors', async () => {
      many();
      fetchPhoto
        .mockResolvedValueOnce('error')
        .mockResolvedValueOnce('error')
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce('error')
        .mockResolvedValueOnce('error');
      await syncColleaguePhotos();
      expect(fetchPhoto).toHaveBeenCalledTimes(5);
    });
  });

  describe('overlap and invalidation', () => {
    it('does not start a second pass while one is running', async () => {
      queryUsers.mockResolvedValue([user('u1', 'u1@x.com')]);
      let release: (v: string) => void = () => {};
      fetchPhoto.mockReturnValueOnce(new Promise<string>((r) => { release = r; }));
      const first = syncColleaguePhotos();
      await vi.waitFor(() => expect(fetchPhoto).toHaveBeenCalledTimes(1));
      await syncColleaguePhotos();
      expect(queryUsers).toHaveBeenCalledTimes(1);
      release('p');
      await first;
      await syncColleaguePhotos();
      expect(queryUsers).toHaveBeenCalledTimes(2);
    });

    it('invalidates after the pass only when a row was stored', async () => {
      queryUsers.mockResolvedValue([user('u1', 'u1@x.com')]);
      fetchPhoto.mockResolvedValueOnce('error');
      await syncColleaguePhotos();
      expect(invalidate).not.toHaveBeenCalled();
      fetchPhoto.mockResolvedValueOnce('p');
      await syncColleaguePhotos();
      expect(invalidate).toHaveBeenCalledTimes(1);
    });
  });

  it('runFullSync finishes while a photo fetch is still pending', async () => {
    queryUsers.mockResolvedValue([user('u1', 'u1@x.com')]);
    let release: (v: string) => void = () => {};
    fetchPhoto.mockReturnValueOnce(new Promise<string>((r) => { release = r; }));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    await runFullSync('tok', { d365: true, powerBi: false, pushPending: false });
    expect(fetchPhoto).toHaveBeenCalledTimes(1);
    release('p');
    await vi.waitFor(() => expect(invalidate).toHaveBeenCalledTimes(2));
  });
});
