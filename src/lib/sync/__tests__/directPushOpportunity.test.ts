import { describe, it, expect, vi, beforeEach } from 'vitest';

const { pushOpportunity, queryOpportunityRemoteId } = vi.hoisted(() => ({
  pushOpportunity: vi.fn(),
  queryOpportunityRemoteId: vi.fn(),
}));

vi.mock('@/lib/utils/offlineUtils', () => ({ isOnline: () => true, isTauriApp: () => true }));
vi.mock('@/lib/auth/authHelpers', () => ({ getAccessToken: vi.fn(async () => 'token') }));
vi.mock('@/lib/sync/d365Adapter', () => ({ getD365Adapter: () => ({ pushOpportunity }) }));
vi.mock('@/lib/db/queries/opportunities', () => ({ markOpportunitySynced: vi.fn(), queryOpportunityRemoteId }));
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
    queryOpportunityRemoteId.mockResolvedValue('opp-remote');
    await directPushOpportunity(createOpportunity({ remoteId: null, contactId: null }));
    expect(pushOpportunity.mock.calls[0][1].remoteId).toBe('opp-remote');
  });

  it('reports names that match nothing in the synced lookup tables', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    queryOpportunityRemoteId.mockResolvedValue(null);
    await directPushOpportunity(createOpportunity({ remoteId: null, contactId: null, primaryVendor: 'Unknown Vendor' }));
    expect(error).toHaveBeenCalledWith(expect.stringContaining('opportunity.primaryvendor'), 'Unknown Vendor');
    error.mockRestore();
  });
});
