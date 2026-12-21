import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Customer } from '@/types/entities';

/** The real sync, schema and queries on an in-memory SQLite; only Dynamics and Power BI are fake. */
interface Sqlite {
  exec(sql: string): void;
  prepare(sql: string): {
    run(...params: unknown[]): { changes: number; lastInsertRowid: number };
    all(...params: unknown[]): Record<string, unknown>[];
  };
}
const { DatabaseSync } = process.getBuiltinModule('node:sqlite' as 'node:fs') as unknown as {
  DatabaseSync: new (path: string) => Sqlite;
};
const sqlite = new DatabaseSync(':memory:');
const numbered = (sql: string) => sql.replace(/\$(\d+)/g, '?$1');
const dynamics: { customers: Customer[]; duringFetch: (() => void) | null } = { customers: [], duringFetch: null };
const powerBi: { arr: { bcn: string; arr: number; currency: string }[]; duringFetch: (() => void) | null } = {
  arr: [{ bcn: 'B1', arr: 5, currency: 'EUR' }],
  duringFetch: null,
};

vi.mock('@tauri-apps/plugin-sql', () => ({
  default: {
    load: async () => ({
      execute: async (sql: string, params: unknown[] = []) => {
        const result = sqlite.prepare(numbered(sql)).run(...params);
        return { rowsAffected: Number(result.changes), lastInsertId: Number(result.lastInsertRowid) };
      },
      select: async (sql: string, params: unknown[] = []) => sqlite.prepare(numbered(sql)).all(...params),
    }),
  },
}));
vi.mock('@/lib/integrations/powerbi/arrAdapter', () => ({ fetchArrByBcn: async () => {
  powerBi.duringFetch?.();
  return powerBi.arr;
} }));
vi.mock('@/lib/integrations/powerbi/revenueInsightsService', () => ({ refreshInsightsFromPowerBi: async () => {} }));
vi.mock('@/lib/integrations/powerbi/customerRevenueDetailService', () => ({ refreshArrMovementFromPowerBi: async () => {} }));
vi.mock('@/lib/utils/offlineUtils', () => ({ isTauriApp: () => true, isOnline: () => true }));
vi.mock('@/lib/auth/authHelpers', () => ({ getAccessToken: async () => 'tok' }));
vi.mock('@/hooks/useColleagues', () => ({ invalidateColleagues: vi.fn(), getColleagues: async () => [] }));
vi.mock('@/lib/sync/d365UserAdapter', () => ({
  fetchD365TeamUserIds: async () => new Set(),
  fetchCloudBeluxSalesUsers: async () => [],
  fetchCloudBeluxSalesUserIds: async () => new Set(),
  fetchBelgiumTeamUsers: async () => [],
}));
vi.mock('@/lib/sync/d365Adapter', () => ({
  getD365Adapter: () => ({
    whoAmI: async () => 'me',
    fetchOptionSets: async () => [],
    fetchLookupTables: async () => [],
    fetchCustomers: async (_token: string, since?: string) => {
      const found = dynamics.customers.filter((c) => !since || c.updatedAt > since);
      dynamics.duringFetch?.();
      return found;
    },
    fetchContacts: async () => [],
    fetchPhoneCalls: async () => [],
    fetchAppointments: async () => [],
    fetchAnnotations: async () => [],
    fetchTasks: async () => [],
    fetchOpportunities: async () => [],
  }),
}));

import { createCustomer } from '@/__tests__/mocks/factories';
import { initDb } from '@/lib/db/client';
import { updateCustomerCloudOwners, updateCustomerLastActivity, updateCustomerVendorIds } from '@/lib/db/queries/customers';
import { runFullSync, syncPowerBiArr } from '@/lib/sync/syncService';
import { useSettingsStore } from '@/store/settingsStore';
import { useSyncStore } from '@/store/syncStore';

const iso = (time: string) => `2026-12-18T${time}:00.000Z`;
const clock = (time: string) => vi.setSystemTime(new Date(iso(time)));
const onServer = (name: string, time: string, over: Partial<Customer> = {}) => {
  dynamics.customers = [createCustomer({ id: 'c9', name, bcn: 'B1', updatedAt: iso(time), ...over })];
};
const stored = () => sqlite.prepare(`SELECT * FROM customers WHERE id = 'c9'`).all()[0];
const sync = async (time: string, withPowerBi = false) => {
  clock(time);
  await runFullSync('tok', { d365: true, powerBi: withPowerBi, pushPending: false });
};

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  clock('09:00');
  for (const method of ['log', 'error', 'warn', 'time', 'timeEnd'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
  await initDb();
  sqlite.exec(`DELETE FROM customers;
    INSERT OR REPLACE INTO app_settings (key, value) VALUES ('mentions_initialized', '1');
    UPDATE app_settings SET value = '${iso('09:30')}' WHERE key = 'last_d365_sync'`);
  dynamics.duringFetch = null;
  powerBi.arr = [{ bcn: 'B1', arr: 5, currency: 'EUR' }];
  powerBi.duringFetch = null;
  useSettingsStore.setState({ syncScopePowerBi: true });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const OWNERS = {
  customerSuccessManagerId: 'u1', customerSuccessManagerName: 'Ann', awsOwnerId: null, awsOwnerName: null,
  azureOwnerId: null, azureOwnerName: null, insideSalesOwnerId: null, insideSalesOwnerName: null,
  accountManagerId: null, accountManagerName: null,
};

describe('a customer changed in Dynamics', () => {
  it.each([true, false])('during a sync comes in at the next one (Power BI: %s)', async (withPowerBi) => {
    onServer('old', '09:50');
    dynamics.duringFetch = () => {
      clock('10:04');
      onServer('new', '10:03');
    };
    await sync('10:02', withPowerBi);
    dynamics.duringFetch = null;
    expect(stored().name).toBe('old');
    await sync('10:32', withPowerBi);
    expect(stored().name).toBe('new');
  });

  it.each<[string, () => Promise<unknown>]>([
    ['revenue is refreshed', () => syncPowerBiArr()],
    ['outdated revenue is cleared', async () => {
      sqlite.exec(`UPDATE customers SET arr = 1`);
      powerBi.arr = [{ bcn: 'other', arr: 5, currency: 'EUR' }];
      await syncPowerBiArr();
    }],
    ['an activity is logged', () => updateCustomerLastActivity('c9', iso('10:25'))],
    ['the cloud owners are saved', () => updateCustomerCloudOwners('c9', OWNERS)],
    ['the vendor ids are saved', () => updateCustomerVendorIds('c9', { mpnId: 'm', apnId: null })],
  ])('comes in when %s here before the next sync', async (_what, write) => {
    onServer('old', '09:50');
    await sync('10:02');
    onServer('new', '10:20');
    clock('10:25');
    await write();
    await sync('10:32');
    expect(stored().name).toBe('new');
  });
});

it('keeps owners saved here when the next sync brings the customer back', async () => {
  onServer('Acme', '09:50');
  await sync('10:02');
  clock('10:25');
  onServer('Acme', '10:25', OWNERS); // sent to Dynamics first, then stored
  await updateCustomerCloudOwners('c9', OWNERS);
  await sync('10:32');
  expect(stored()).toMatchObject({ customer_success_manager_id: 'u1', customer_success_manager_name: 'Ann' });
});

it('repairs customers that the previous version gave a date of its own', async () => {
  onServer('old', '09:50');
  await sync('10:02');
  onServer('new', '10:03'); // missed: the local date was later, and the last sync started after it
  sqlite.exec(`UPDATE customers SET updated_at = '${iso('10:20')}', arr = 5;
    UPDATE app_settings SET value = '${iso('10:15')}' WHERE key = 'last_d365_sync';
    UPDATE app_settings SET value = '56' WHERE key = 'schema_version'`);
  const { updated_at: _date, ...before } = stored();
  await initDb();
  expect(stored()).toEqual({ ...before, updated_at: '' });
  await sync('10:32');
  expect(stored()).toMatchObject({ name: 'new', updated_at: iso('10:03'), arr: 5 });
  const settings = () => sqlite.prepare(`SELECT key, value FROM app_settings WHERE key IN ('last_d365_sync', 'schema_version') ORDER BY key`).all();
  const after = settings();
  expect(after[1].value).toBe('58');
  await initDb();
  expect(settings()).toEqual(after);
});

it('never touches Power BI while it is switched off, even when a sync asks for it', async () => {
  onServer('Acme', '09:50');
  await sync('10:02');
  sqlite.exec(`UPDATE customers SET arr = 1; DELETE FROM sync_records`);
  useSettingsStore.setState({ syncScopePowerBi: false });
  try {
    await sync('10:32', true);
    await syncPowerBiArr();
  } finally {
    useSettingsStore.setState({ syncScopePowerBi: true });
  }
  expect(stored().arr).toBe(1);
  expect(sqlite.prepare(`SELECT * FROM sync_records WHERE sync_type = 'powerbi_arr'`).all()).toEqual([]);
});

it('stops quietly when Power BI is switched off while it is being read', async () => {
  onServer('Acme', '09:50');
  await sync('10:02');
  sqlite.exec(`UPDATE customers SET arr = 1; DELETE FROM sync_records`);
  useSyncStore.setState({ syncErrors: [] });
  powerBi.duringFetch = () => {
    useSettingsStore.setState({ syncScopePowerBi: false });
    throw new Error('Power BI is turned off in Settings › Sync.');
  };
  try {
    await syncPowerBiArr();
  } finally {
    useSettingsStore.setState({ syncScopePowerBi: true });
  }
  expect(useSyncStore.getState().syncErrors).toEqual([]);
  expect(sqlite.prepare(`SELECT status FROM sync_records WHERE sync_type = 'powerbi_arr'`).all()).toEqual([{ status: 'success' }]);
  expect(stored().arr).toBe(1);
});
