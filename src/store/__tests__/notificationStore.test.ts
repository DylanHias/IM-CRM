import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppNotification } from '@/lib/db/queries/notifications';

const q = vi.hoisted(() => ({
  queryRecentNotifications: vi.fn(),
  queryUnreadNotificationCount: vi.fn(),
  markNotificationRead: vi.fn(),
  markAllNotificationsRead: vi.fn(),
  hideNotification: vi.fn(),
}));
const tauri = vi.hoisted(() => ({ value: true }));
vi.mock('@/lib/db/queries/notifications', () => q);
vi.mock('@/lib/utils/offlineUtils', () => ({ isTauriApp: () => tauri.value }));

import { useNotificationStore } from '@/store/notificationStore';

const item = (id: string) => ({ id }) as AppNotification;
const state = () => useNotificationStore.getState();

describe('notificationStore', () => {
  beforeEach(() => {
    tauri.value = true;
    useNotificationStore.setState({ items: [], unread: 0 });
    q.queryRecentNotifications.mockReset().mockResolvedValue([item('n1')]);
    q.queryUnreadNotificationCount.mockReset().mockResolvedValue(1);
    q.markNotificationRead.mockReset().mockResolvedValue(undefined);
    q.markAllNotificationsRead.mockReset().mockResolvedValue(undefined);
    q.hideNotification.mockReset().mockResolvedValue(undefined);
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('loads the list and the unread count', async () => {
    await state().load();
    expect(state()).toMatchObject({ items: [{ id: 'n1' }], unread: 1 });
  });

  it('an older load that lands last does not replace the newer result', async () => {
    let finishOld: (rows: AppNotification[]) => void = () => {};
    q.queryRecentNotifications.mockReturnValueOnce(new Promise((resolve) => { finishOld = resolve; }));
    const old = state().load();
    q.queryRecentNotifications.mockResolvedValueOnce([item('new')]);
    await state().load();
    finishOld([item('old')]);
    await old;
    expect(state().items).toEqual([{ id: 'new' }]);
  });

  it('a failing reload is logged and keeps the last state', async () => {
    await state().load();
    q.queryRecentNotifications.mockRejectedValue(new Error('db'));
    await expect(state().load()).resolves.toBeUndefined();
    expect(state()).toMatchObject({ items: [{ id: 'n1' }], unread: 1 });
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('[mention]'), expect.any(Error));
  });

  it('marks one or all as read and then reloads', async () => {
    q.queryUnreadNotificationCount.mockResolvedValue(0);
    await state().markRead('n1');
    expect(q.markNotificationRead).toHaveBeenCalledWith('n1');
    await state().markAllRead();
    expect(q.markAllNotificationsRead).toHaveBeenCalledTimes(1);
    expect(q.queryRecentNotifications).toHaveBeenCalledTimes(2);
  });

  it('removes one and then reloads', async () => {
    q.queryRecentNotifications.mockResolvedValue([]);
    await state().remove('n1');
    expect(q.hideNotification).toHaveBeenCalledWith('n1');
    expect(state().items).toEqual([]);
  });

  it('a failed removal is logged and does not throw', async () => {
    q.hideNotification.mockRejectedValue(new Error('db'));
    await expect(state().remove('n1')).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('[mention]'), expect.any(Error));
  });

  it('a failed mark is logged and does not throw', async () => {
    q.markNotificationRead.mockRejectedValue(new Error('db'));
    await expect(state().markRead('n1')).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('[mention]'), expect.any(Error));
  });

  it('does nothing outside the desktop app', async () => {
    tauri.value = false;
    await state().load();
    await state().markRead('n1');
    await state().markAllRead();
    await state().remove('n1');
    Object.values(q).forEach((fn) => expect(fn).not.toHaveBeenCalled());
    expect(state()).toMatchObject({ items: [], unread: 0 });
  });
});
