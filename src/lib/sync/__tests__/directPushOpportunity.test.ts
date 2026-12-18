import { describe, it, expect, vi, beforeEach } from 'vitest';

const { pushOpportunity, queryStoredRow } = vi.hoisted(() => ({
  pushOpportunity: vi.fn(),
  queryStoredRow: vi.fn(),
}));

vi.mock('@/lib/utils/offlineUtils', () => ({ isOnline: () => true, isTauriApp: () => true }));
vi.mock('@/lib/auth/authHelpers', () => ({ getAccessToken: vi.fn(async () => 'token') }));
vi.mock('@/lib/sync/d365Adapter', () => ({ getD365Adapter: () => ({ pushOpportunity }) }));
vi.mock('@/lib/db/queries/syncedBase', async (original) => ({
  ...(await original<typeof import('@/lib/db/queries/syncedBase')>()),
  queryStoredRow,
}));
vi.mock('@/lib/db/queries/optionSets', () => ({ queryOptionSetValue: vi.fn(async () => null) }));
vi.mock('@/lib/db/queries/lookupTables', () => ({ queryLookupTableIds: vi.fn(async () => []) }));

import { directPushOpportunity } from '@/lib/sync/directPushService';
import { createOpportunity } from '@/__tests__/mocks/factories';

describe('directPushOpportunity', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    pushOpportunity.mockResolvedValue('opp-remote');
  });

  it('updates instead of creating twice when a background sync already created it', async () => {
    queryStoredRow.mockResolvedValue({ id: 'o1', remote_id: 'opp-remote', sync_status: 'pending', updated_at: '' });
    await directPushOpportunity(createOpportunity({ id: 'o1', remoteId: null, contactId: null }));
    expect(pushOpportunity.mock.calls[0][1].remoteId).toBe('opp-remote');
  });

  it('reports names that match nothing in the synced lookup tables', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    queryStoredRow.mockResolvedValue({ id: 'o1', remote_id: null, sync_status: 'pending', updated_at: '', primary_vendor: 'Unknown Vendor' });
    await directPushOpportunity(createOpportunity({ id: 'o1', remoteId: null, contactId: null, primaryVendor: 'Unknown Vendor' }));
    expect(error).toHaveBeenCalledWith(expect.stringContaining('opportunity.primaryvendor'), 'Unknown Vendor');
    error.mockRestore();
  });
});
