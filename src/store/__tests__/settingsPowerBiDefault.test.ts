import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ settings: {} as Record<string, string>, appSettings: {} as Record<string, string> }));
vi.mock('@/lib/utils/offlineUtils', () => ({ isTauriApp: () => true }));
vi.mock('@/lib/db/queries/settings', () => ({ getAllAppSettings: async () => db.settings }));
vi.mock('@/lib/db/queries/sync', () => ({
  getAppSetting: async (key: string) => db.appSettings[key] ?? null,
  setAppSetting: async (key: string, value: string) => {
    db.settings[key] = value;
  },
}));

import { useSettingsStore } from '../settingsStore';

const hydrate = () => useSettingsStore.getState().hydrateFromDb();
const powerBi = () => useSettingsStore.getState().syncScopePowerBi;

beforeEach(() => {
  db.settings = {};
  db.appSettings = {};
  useSettingsStore.getState().resetAll();
});

describe('Power BI on first launch', () => {
  it('starts off for a new user, and remembers that', async () => {
    useSettingsStore.setState({ syncScopePowerBi: true }); // whatever an old browser cache says
    await hydrate();
    expect(powerBi()).toBe(false);
    expect(db.settings['settings.syncScopePowerBi']).toBe('false');
  });

  it('stays on for someone who already synced with an earlier version', async () => {
    db.appSettings.last_d365_sync = '2026-12-01T10:00:00.000Z';
    await hydrate();
    expect(powerBi()).toBe(true);
    expect(db.settings['settings.syncScopePowerBi']).toBe('true');
  });

  it('keeps a choice the user already made', async () => {
    db.appSettings.last_d365_sync = '2026-12-01T10:00:00.000Z';
    db.settings['settings.syncScopePowerBi'] = 'false';
    await hydrate();
    expect(powerBi()).toBe(false);
  });

  it('defaults to off', () => {
    expect(powerBi()).toBe(false);
  });
});
