import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createActivity, createOpportunity } from '@/__tests__/mocks/factories';

const call = createActivity({ type: 'call', remoteId: 'call' });
const meeting = createActivity({ remoteId: 'meeting' });
const note = createActivity({ type: 'note', remoteId: 'note' });
const opp = createOpportunity({ remoteId: 'opp' });

const order: string[] = [];
const scan = vi.fn();
const getSetting = vi.fn();
const setSetting = vi.fn();
const updateRecord = vi.fn();
const queryRecent = vi.fn(async (): Promise<unknown[]> => []);
let settings: Record<string, string>;

vi.mock('@/lib/db/queries/notifications', () => ({
  queryRecentNotifications: () => queryRecent(),
  queryUnreadNotificationCount: async () => 0,
}));
vi.mock('@/lib/mentions/scanMentions', () => ({ scanMentionsAfterPull: (i: unknown) => scan(i) }));
vi.mock('@/lib/utils/offlineUtils', () => ({ isTauriApp: () => true }));
vi.mock('@/hooks/useColleagues', () => ({ invalidateColleagues: vi.fn() }));
vi.mock('@/lib/sync/d365Adapter', () => ({
  getD365Adapter: () => ({
    whoAmI: async () => 'me',
    fetchCustomers: async () => [],
    fetchContacts: async () => [],
    fetchPhoneCalls: async () => [call],
    fetchAppointments: async () => [meeting],
    fetchAnnotations: async () => [note],
    fetchTasks: async () => [],
    fetchOpportunities: async () => [opp],
  }),
}));
vi.mock('@/lib/sync/d365UserAdapter', () => ({
  fetchD365TeamUserIds: async () => new Set(),
  fetchCloudBeluxSalesUsers: async () => [],
  fetchCloudBeluxSalesUserIds: async () => new Set(),
  fetchBelgiumTeamUsers: async () => [],
}));
vi.mock('@/lib/db/queries/activities', async (original) => ({
  ...(await original<typeof import('@/lib/db/queries/activities')>()),
  bulkUpsertActivities: async () => {
    order.push('activities');
    return { inserted: 3, updated: 0, skipped: 0, errors: 0 };
  },
}));
vi.mock('@/lib/db/queries/opportunities', async (original) => ({
  ...(await original<typeof import('@/lib/db/queries/opportunities')>()),
  bulkUpsertOpportunities: async () => {
    order.push('opportunities');
    return { inserted: 1, updated: 0, skipped: 0, errors: 0 };
  },
}));
vi.mock('@/lib/db/queries/sync', () => ({
  insertSyncRecord: async () => 1,
  updateSyncRecord: (...a: unknown[]) => updateRecord(...a),
  getAppSetting: (key: string) => getSetting(key),
  setAppSetting: (key: string, value: string) => setSetting(key, value),
  queryRecentSyncRecords: async () => [],
}));

import { runFullSync } from '@/lib/sync/syncService';

const sync = () => runFullSync('tok', { d365: true, powerBi: false, pushPending: false });

describe('mention scan during a Dynamics pull', () => {
  beforeEach(() => {
    order.length = 0;
    settings = { last_d365_sync: '2026-12-01T00:00:00.000Z', mentions_initialized: '1' };
    getSetting.mockReset().mockImplementation(async (key: string) => settings[key] ?? null);
    setSetting.mockReset().mockImplementation(async (key: string, value: string) => {
      order.push(key);
      settings[key] = value;
    });
    updateRecord.mockReset();
    scan.mockReset().mockImplementation(async () => {
      order.push('scan');
      return 0;
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'time').mockImplementation(() => {});
    vi.spyOn(console, 'timeEnd').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const expectSuccess = () => {
    expect(updateRecord).toHaveBeenCalledWith(1, 'success', 4, 0, null);
    expect(order).toContain('last_d365_sync');
  };

  it('scans the pulled records after they are written and before the watermark moves', async () => {
    await sync();
    expect(scan.mock.calls).toEqual([[{ activities: [call, meeting, note], opportunities: [opp], silent: false, includeLocal: false }]]);
    expect(order).toEqual(['activities', 'opportunities', 'scan', 'mentions_initialized', 'last_d365_sync', 'last_d365_sync_finished']);
  });

  it.each([
    ['without a watermark', { last_d365_sync: '', mentions_initialized: '1' }, false],
    ['on the first scan ever, which covers local records too', { last_d365_sync: '2026-12-01T00:00:00.000Z' }, true],
  ])('is silent %s', async (_n, stored, includeLocal) => {
    settings = { ...stored } as Record<string, string>;
    await sync();
    expect(scan).toHaveBeenCalledWith(expect.objectContaining({ silent: true, includeLocal }));
    expect(settings.mentions_initialized).toBe('1');
  });

  it('refreshes the bell after the scan', async () => {
    queryRecent.mockImplementation(async () => {
      order.push('bell');
      return [];
    });
    await sync();
    expect(order.filter((o) => o === 'scan' || o === 'bell')).toEqual(['scan', 'bell']);
  });

  it('a failing or hanging bell refresh leaves the sync successful', async () => {
    queryRecent.mockRejectedValueOnce(new Error('db'));
    await sync();
    expectSuccess();
    await vi.waitFor(() => expect(console.error).toHaveBeenCalledWith(expect.stringContaining('[mention]'), expect.any(Error)));

    order.length = 0;
    queryRecent.mockReturnValueOnce(new Promise(() => {}));
    await sync();
    expectSuccess();
  });

  it('a failed scan leaves the sync successful and the feature uninitialised', async () => {
    settings = { last_d365_sync: '2026-12-01T00:00:00.000Z' };
    scan.mockResolvedValue(null);
    await sync();
    expectSuccess();
    expect(settings.mentions_initialized).toBeUndefined();
  });

  describe('the watermark after a scan', () => {
    const DAY = 24 * 60 * 60_000;
    const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

    it('stays put while the scan fails, says so, and moves on after the next good scan', async () => {
      const before = ago(60 * 60_000);
      settings = { last_d365_sync: before, mentions_initialized: '1' };
      scan.mockResolvedValueOnce(null);
      await sync();
      expect(settings.last_d365_sync).toBe(before);
      expect(Date.now() - Date.parse(settings.last_d365_sync_finished)).toBeLessThan(60_000);
      expect(console.error).toHaveBeenCalledWith(expect.stringMatching(/^\[mention\].*fetch/));

      await sync();
      expect(Date.parse(settings.last_d365_sync)).toBeGreaterThan(Date.parse(before));
    });

    it('stays put when the scan could not even start', async () => {
      const before = ago(60 * 60_000);
      settings = { last_d365_sync: before };
      getSetting.mockImplementation(async (key: string) => {
        if (key === 'mentions_initialized') throw new Error('db');
        return settings[key] ?? null;
      });
      await sync();
      expect(settings.last_d365_sync).toBe(before);
    });

    it('moves when the scan cannot run at all, without counting as a first scan', async () => {
      const before = ago(60 * 60_000);
      settings = { last_d365_sync: before };
      scan.mockResolvedValue('cannot-run');
      await sync();
      expect(Date.parse(settings.last_d365_sync)).toBeGreaterThan(Date.parse(before));
      expect(settings.mentions_initialized).toBeUndefined();
    });

    it('moves after a failed scan when there was none yet, so the setup does not return', async () => {
      settings = { last_d365_sync: '' };
      scan.mockResolvedValue(null);
      await sync();
      expect(settings.last_d365_sync).not.toBe('');
    });

    it('is not held for more than two weeks', async () => {
      const before = ago(15 * DAY);
      settings = { last_d365_sync: before, mentions_initialized: '1' };
      scan.mockResolvedValue(null);
      await sync();
      expect(Date.parse(settings.last_d365_sync)).toBeGreaterThan(Date.parse(before));
    });
  });

  it('an error around the scan is logged and leaves the sync successful', async () => {
    getSetting.mockImplementation(async (key: string) => {
      if (key === 'mentions_initialized') throw new Error('db');
      return settings[key] ?? null;
    });
    await sync();
    expectSuccess();
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('[mention]'), expect.any(Error));
  });
});
