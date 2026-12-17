import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const queryUsers = vi.fn();
const queryPhotos = vi.fn();
const upsert = vi.fn();
const fetchPhoto = vi.fn();

vi.mock('@/lib/db/queries/cloudBeluxUsers', () => ({
  queryAllCloudBeluxUsers: () => queryUsers(),
  replaceCloudBeluxUsers: vi.fn(),
}));
vi.mock('@/lib/db/queries/colleaguePhotos', () => ({
  queryColleaguePhotos: () => queryPhotos(),
  upsertColleaguePhoto: (...a: unknown[]) => upsert(...a),
}));
vi.mock('@/lib/auth/graphApi', () => ({
  fetchUserPhoto: (email: string) => fetchPhoto(email),
}));

import { syncColleaguePhotos } from '@/lib/sync/syncService';

const user = (id: string, email: string | null) => ({ id, name: id, email, jobTitle: null });
const DAY = 24 * 60 * 60 * 1000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

describe('syncColleaguePhotos', () => {
  beforeEach(() => {
    queryUsers.mockReset();
    queryPhotos.mockReset();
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
});
