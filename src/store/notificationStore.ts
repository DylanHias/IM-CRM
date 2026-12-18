import { create } from 'zustand';
import {
  hideNotification,
  markAllNotificationsRead,
  markNotificationRead,
  queryRecentNotifications,
  queryUnreadNotificationCount,
  type AppNotification,
} from '@/lib/db/queries/notifications';
import { isTauriApp } from '@/lib/utils/offlineUtils';

interface NotificationState {
  items: AppNotification[];
  unread: number;
  /** Never rejects: a failure is logged and the last state stays. */
  load: () => Promise<void>;
  markRead: (id: string) => Promise<void>;
  markAllRead: () => Promise<void>;
  remove: (id: string) => Promise<void>;
}

let latestLoad = 0; // only the newest load may set state, an older one can land last

export const useNotificationStore = create<NotificationState>((set, get) => ({
  items: [],
  unread: 0,

  load: async () => {
    if (!isTauriApp()) return;
    const mine = ++latestLoad;
    try {
      const [items, unread] = await Promise.all([queryRecentNotifications(), queryUnreadNotificationCount()]);
      if (mine === latestLoad) set({ items, unread });
    } catch (err) {
      console.error('[mention] Failed to load notifications:', err);
    }
  },

  markRead: async (id) => {
    if (!isTauriApp()) return;
    try {
      await markNotificationRead(id);
    } catch (err) {
      console.error('[mention] Failed to mark notification as read:', err);
      return;
    }
    await get().load();
  },

  markAllRead: async () => {
    if (!isTauriApp()) return;
    try {
      await markAllNotificationsRead();
    } catch (err) {
      console.error('[mention] Failed to mark all notifications as read:', err);
      return;
    }
    await get().load();
  },

  remove: async (id) => {
    if (!isTauriApp()) return;
    try {
      await hideNotification(id);
    } catch (err) {
      console.error('[mention] Failed to remove notification:', err);
      return;
    }
    await get().load();
  },
}));
