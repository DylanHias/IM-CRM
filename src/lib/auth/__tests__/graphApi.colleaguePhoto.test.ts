import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/lib/auth/authHelpers', () => ({ getAccessToken: vi.fn() }));

import { getAccessToken } from '@/lib/auth/authHelpers';
import { fetchUserPhoto } from '@/lib/auth/graphApi';

const mockGetAccessToken = vi.mocked(getAccessToken);

describe('fetchUserPhoto', () => {
  beforeEach(() => {
    mockGetAccessToken.mockResolvedValue('fake-token');
  });
  afterEach(() => vi.restoreAllMocks());

  it('returns a data URL on 200 and encodes the email in the path', async () => {
    const blob = new Blob([new Uint8Array([0xff, 0xd8])], { type: 'image/jpeg' });
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, blob: () => Promise.resolve(blob) });
    global.fetch = fetchMock;

    const result = await fetchUserPhoto('a+b@x.com');

    expect(result).toMatch(/^data:image\/jpeg;base64,/);
    expect(fetchMock.mock.calls[0][0]).toBe('https://graph.microsoft.com/v1.0/users/a%2Bb%40x.com/photo/$value');
  });

  it('returns null on 404 (no photo set)', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 404 });
    expect(await fetchUserPhoto('a@x.com')).toBeNull();
  });

  it.each([
    ['says nothing when Graph reports a missing photo', 'ImageNotFound', 0],
    ['logs the reason Graph gives for any other 404', 'ErrorEntityNotFound', 1],
  ])('%s', async (_name, code, logged) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    global.fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { code } }), { status: 404 }));
    expect(await fetchUserPhoto('a@x.com')).toBeNull();
    expect(warn).toHaveBeenCalledTimes(logged);
    if (logged) expect(warn).toHaveBeenCalledWith(expect.stringContaining('[auth]'), code);
  });

  it.each([401, 429])('returns blocked on %s, which hits every colleague', async (status) => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status });
    expect(await fetchUserPhoto('a@x.com')).toBe('blocked');
    expect(err).toHaveBeenCalledWith(expect.stringContaining('[auth]'), status);
  });

  it('returns blocked and logs when getting the token throws', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockGetAccessToken.mockRejectedValue(new Error('network'));
    global.fetch = vi.fn();
    expect(await fetchUserPhoto('a@x.com')).toBe('blocked');
    expect(global.fetch).not.toHaveBeenCalled();
    expect(err).toHaveBeenCalledWith(expect.stringContaining('[auth]'), expect.any(Error));
  });

  it('returns error and logs [auth] on 403', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 403 });
    expect(await fetchUserPhoto('a@x.com')).toBe('error');
    expect(err).toHaveBeenCalledWith(expect.stringContaining('[auth]'), expect.anything());
  });

  it('returns error when fetch throws', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    global.fetch = vi.fn().mockRejectedValue(new Error('offline'));
    expect(await fetchUserPhoto('a@x.com')).toBe('error');
    expect(err).toHaveBeenCalled();
  });

  it('returns blocked (not null) when there is no token', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockGetAccessToken.mockResolvedValue(null);
    global.fetch = vi.fn();
    expect(await fetchUserPhoto('a@x.com')).toBe('blocked');
    expect(global.fetch).not.toHaveBeenCalled();
    expect(err).toHaveBeenCalled();
  });
});
