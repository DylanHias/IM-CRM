import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const execute = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/lib/utils/offlineUtils', () => ({ isTauriApp: () => true }));
vi.mock('@/lib/db/client', () => ({ getDb: async () => ({ select: async () => [], execute }) }));
vi.mock('@/lib/sync/syncService', () => ({ resetSyncWatermark: async () => {} }));
vi.mock('@tauri-apps/plugin-autostart', () => ({ isEnabled: async () => false }));

import { GeneralSettings } from '../GeneralSettings';
import { useNotificationStore } from '@/store/notificationStore';

const load = vi.fn(async () => {});

const clearDatabase = async () => {
  render(<GeneralSettings />);
  await userEvent.click(screen.getByRole('button', { name: /^Clear/ }));
  const buttons = await screen.findAllByRole('button', { name: /^Clear/ });
  await userEvent.click(buttons[buttons.length - 1]);
};

describe('clearing the local database', () => {
  beforeEach(() => {
    load.mockClear();
    toast.success.mockClear();
    toast.error.mockClear();
    execute.mockReset().mockResolvedValue({ rowsAffected: 0 });
    useNotificationStore.setState({ load });
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('refreshes the bell', async () => {
    await clearDatabase();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Local database cleared'));
    expect(load).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])('makes the next tag scan a first one again, also when clearing fails halfway (%s)', async (fails) => {
    execute.mockImplementation(async (sql: string) => {
      if (fails && sql.includes('contacts')) throw new Error('db');
    });
    await clearDatabase();
    await waitFor(() => expect(load).toHaveBeenCalled());
    expect(execute).toHaveBeenCalledWith(`DELETE FROM app_settings WHERE key = 'mentions_initialized'`);
  });

  it('refreshes the bell too when it fails halfway', async () => {
    execute.mockImplementation(async (sql: string) => {
      if (sql.includes('contacts')) throw new Error('db');
    });
    await clearDatabase();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Failed to clear local database'));
    expect(execute).toHaveBeenCalledWith('DELETE FROM notifications');
    await waitFor(() => expect(load).toHaveBeenCalledTimes(1));
  });
});
