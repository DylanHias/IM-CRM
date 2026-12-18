import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';

const queryUsers = vi.fn();

vi.mock('@/lib/db/queries/belgiumTeamUsers', () => ({
  queryAllBelgiumTeamUsers: () => queryUsers(),
}));

import { useColleagues, invalidateColleagues } from '@/hooks/useColleagues';
import { colleagueColor } from '@/lib/mentions/colleagueColor';

const user = (id: string, name: string) => ({ id, name, email: `${id}@x.com`, jobTitle: `${id} title` });

describe('useColleagues', () => {
  beforeEach(() => {
    queryUsers.mockReset();
    invalidateColleagues();
  });
  afterEach(() => vi.restoreAllMocks());

  it('gives a colour, formats names and sorts by name', async () => {
    queryUsers.mockResolvedValue([user('u2', 'Zed, Anna'), user('u1', 'Hias, Dylan')]);
    const { result } = renderHook(() => useColleagues());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.colleagues).toEqual([
      { id: 'u2', name: 'Anna Zed', email: 'u2@x.com', color: colleagueColor(1), jobTitle: 'u2 title' },
      { id: 'u1', name: 'Dylan Hias', email: 'u1@x.com', color: colleagueColor(0), jobTitle: 'u1 title' },
    ]);
  });

  it('refreshes mounted hooks after invalidateColleagues', async () => {
    queryUsers.mockResolvedValueOnce([user('u1', 'Hias, Dylan')]);
    const { result } = renderHook(() => useColleagues());
    await waitFor(() => expect(result.current.colleagues).toHaveLength(1));
    queryUsers.mockResolvedValueOnce([user('u1', 'Hias, Dylan'), user('u2', 'Zed, Anna')]);
    act(() => invalidateColleagues());
    await waitFor(() => expect(result.current.colleagues).toHaveLength(2));
  });

  it('logs a failed load, stops loading and retries on next mount', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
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

  it('ignores a stale load that lands after invalidate', async () => {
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
