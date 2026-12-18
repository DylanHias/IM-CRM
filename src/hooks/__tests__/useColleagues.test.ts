import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';

const queryUsers = vi.fn();
const queryPhotos = vi.fn();

vi.mock('@/lib/db/queries/cloudBeluxUsers', () => ({
  queryAllCloudBeluxUsers: () => queryUsers(),
}));
vi.mock('@/lib/db/queries/colleaguePhotos', () => ({
  queryColleaguePhotos: () => queryPhotos(),
}));

import { useColleagues, invalidateColleagues } from '@/hooks/useColleagues';

const user = (id: string, name: string) => ({ id, name, email: `${id}@x.com`, jobTitle: `${id} title` });

describe('useColleagues', () => {
  beforeEach(() => {
    queryUsers.mockReset();
    queryPhotos.mockReset();
    invalidateColleagues();
  });
  afterEach(() => vi.restoreAllMocks());

  it('joins photos, formats names and sorts by name', async () => {
    queryUsers.mockResolvedValue([user('u2', 'Zed, Anna'), user('u1', 'Hias, Dylan')]);
    queryPhotos.mockResolvedValue(new Map([['u1', { photo: 'data:img', fetchedAt: 't' }]]));
    const { result } = renderHook(() => useColleagues());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.colleagues).toEqual([
      { id: 'u2', name: 'Anna Zed', email: 'u2@x.com', photo: null, jobTitle: 'u2 title' },
      { id: 'u1', name: 'Dylan Hias', email: 'u1@x.com', photo: 'data:img', jobTitle: 'u1 title' },
    ]);
  });

  it('refreshes mounted hooks after invalidateColleagues', async () => {
    queryPhotos.mockResolvedValue(new Map());
    queryUsers.mockResolvedValueOnce([user('u1', 'Hias, Dylan')]);
    const { result } = renderHook(() => useColleagues());
    await waitFor(() => expect(result.current.colleagues).toHaveLength(1));
    queryUsers.mockResolvedValueOnce([user('u1', 'Hias, Dylan'), user('u2', 'Zed, Anna')]);
    act(() => invalidateColleagues());
    await waitFor(() => expect(result.current.colleagues).toHaveLength(2));
  });

  it('logs a failed load, stops loading and retries on next mount', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    queryPhotos.mockResolvedValue(new Map());
    queryUsers.mockRejectedValueOnce(new Error('db down'));
    const first = renderHook(() => useColleagues());
    await waitFor(() => expect(first.result.current.loading).toBe(false));
    expect(first.result.current.colleagues).toEqual([]);
    expect(err).toHaveBeenCalledWith('[mention] failed to load colleagues:', expect.any(Error));
    first.unmount();

    queryUsers.mockResolvedValueOnce([user('u1', 'Hias, Dylan')]);
    const second = renderHook(() => useColleagues());
    await waitFor(() => expect(second.result.current.colleagues).toHaveLength(1));
  });

  it('still lists colleagues when their photos cannot be read', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    queryUsers.mockResolvedValue([user('u1', 'Hias, Dylan')]);
    queryPhotos.mockRejectedValue(new Error('db'));
    const { result } = renderHook(() => useColleagues());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.colleagues).toEqual([expect.objectContaining({ name: 'Dylan Hias', photo: null })]);
    expect(err).toHaveBeenCalledWith(expect.stringMatching(/^\[mention\].*photos/), expect.any(Error));
  });

  it('ignores a stale load that lands after invalidate', async () => {
    queryPhotos.mockResolvedValue(new Map());
    let releaseStale: (v: unknown) => void = () => {};
    queryUsers.mockReturnValueOnce(new Promise((r) => { releaseStale = r; }));
    const { result } = renderHook(() => useColleagues());
    queryUsers.mockResolvedValueOnce([user('u2', 'Zed, Anna')]);
    act(() => invalidateColleagues());
    await waitFor(() => expect(result.current.colleagues).toHaveLength(1));
    await act(async () => { releaseStale([user('u1', 'Old, Stale'), user('u3', 'Old, Two')]); });
    expect(result.current.colleagues.map((c) => c.id)).toEqual(['u2']);
  });
});
