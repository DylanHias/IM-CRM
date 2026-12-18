import { describe, it, expect, beforeEach, afterEach, vi, afterAll } from 'vitest';
import type { Opportunity } from '@/types/entities';

describe('d365Adapter', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...originalEnv };
    delete process.env.NEXT_PUBLIC_D365_BASE_URL;
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('returns MockD365Adapter when no env vars', async () => {
    const { getD365Adapter } = await import('../d365Adapter');
    const adapter = getD365Adapter();
    expect(adapter.constructor.name).toBe('MockD365Adapter');
  });

  it('returns RealD365Adapter when D365 URL set', async () => {
    process.env.NEXT_PUBLIC_D365_BASE_URL = 'https://d365.example.com';
    const { getD365Adapter } = await import('../d365Adapter');
    const adapter = getD365Adapter();
    expect(adapter.constructor.name).toBe('RealD365Adapter');
  });

  it('MockD365Adapter.fetchCustomers returns mock data', async () => {
    const { getD365Adapter } = await import('../d365Adapter');
    const adapter = getD365Adapter();
    const customers = await adapter.fetchCustomers('mock-token');
    expect(Array.isArray(customers)).toBe(true);
    expect(customers.length).toBeGreaterThan(0);
  });

  it('MockD365Adapter.pushActivity returns formatted ID', async () => {
    const { getD365Adapter } = await import('../d365Adapter');
    const adapter = getD365Adapter();
    const { createActivity } = await import('@/__tests__/mocks/factories');
    const activity = createActivity();
    const remoteId = await adapter.pushActivity('mock-token', activity);
    expect(remoteId).toMatch(/^D365-ACT-/);
  });

  it('MockD365Adapter.pushFollowUp returns formatted ID', async () => {
    const { getD365Adapter } = await import('../d365Adapter');
    const adapter = getD365Adapter();
    const { createFollowUp } = await import('@/__tests__/mocks/factories');
    const followUp = createFollowUp();
    const remoteId = await adapter.pushFollowUp('mock-token', followUp);
    expect(remoteId).toMatch(/^D365-FU-/);
  });

  describe('RealD365Adapter.pushOpportunity lookups', () => {
    const options = {
      stage: null, sellType: null, opportunityType: null, recordType: null, source: null,
      singleOrCrossSell: null, awsPartnerType: null, awsServiceType: null, apnTagging: null,
      endUserType: null, supportType: null, migrationType: null, publicSectorSegment: null,
    };
    const lookups = { primaryVendorIds: ['vendor-1'], serviceNameId: 'service-1', countryId: 'country-1', currencyId: 'currency-1' };
    const current = {
      _parentaccountid_value: 'ACCOUNT-1',
      _parentcontactid_value: 'contact-1',
      _im360_primaryvendorid_value: 'vendor-1',
      _im360_servicename1_value: 'service-1',
      _im360_country_value: 'country-1',
      _transactioncurrencyid_value: 'currency-1',
      _im360_secondaryowner_value: 'owner-1',
    };

    const push = async (
      { remote = current, readStatus = 200, writeStatus = 204, ...overrides }: Partial<Opportunity> & { remote?: object; readStatus?: number; writeStatus?: number } = {},
      lookupValues = lookups,
    ) => {
      process.env.NEXT_PUBLIC_D365_BASE_URL = 'https://d365.example.com';
      const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === 'PATCH') return new Response(null, { status: writeStatus });
        if (init?.method === 'POST') {
          return new Response(null, { status: 204, headers: { 'OData-EntityId': 'https://d365.example.com/opportunities(11111111-1111-1111-1111-111111111111)' } });
        }
        return new Response(JSON.stringify(remote), { status: readStatus });
      });
      vi.stubGlobal('fetch', fetchMock);
      const { getD365Adapter } = await import('../d365Adapter');
      const { createOpportunity } = await import('@/__tests__/mocks/factories');
      const opportunity = createOpportunity({
        remoteId: 'opp-1', status: 'Open', customerId: 'account-1', contactId: 'local-contact',
        primaryVendor: 'AWS - CONSOLIDATED', secondaryOwnerId: 'owner-1', expirationDate: '2027-01-31', ...overrides,
      });
      await getD365Adapter().pushOpportunity('token', opportunity, options, lookupValues, 'contact-1');
      const write = fetchMock.mock.calls.find(([, init]) => init?.method === 'PATCH' || init?.method === 'POST');
      const body = JSON.parse(String(write?.[1]?.body ?? '{}')) as Record<string, unknown>;
      return { body, binds: Object.keys(body).filter((k) => k.endsWith('@odata.bind')), fetchMock };
    };

    afterEach(() => vi.unstubAllGlobals());

    it('sends no lookups when only the expiry date changed', async () => {
      const { body, binds } = await push();
      expect(body.estimatedclosedate).toBe('2027-01-31');
      expect(binds).toEqual([]);
    });

    it('sends only the lookup that changed', async () => {
      const { body, binds } = await push({}, { ...lookups, primaryVendorIds: ['vendor-2'] });
      expect(binds).toEqual(['im360_primaryvendorid@odata.bind']);
      expect(body['im360_primaryvendorid@odata.bind']).toBe('/im360_vendors(vendor-2)');
    });

    it('keeps the vendor when a same-named one resolves to another id', async () => {
      const { binds } = await push({
        remote: { ...current, '_im360_primaryvendorid_value@OData.Community.Display.V1.FormattedValue': 'AWS - Consolidated' },
      }, { ...lookups, primaryVendorIds: ['vendor-duplicate'] });
      expect(binds).toEqual([]);
    });

    it('keeps the service when a same-named one resolves to another id', async () => {
      const { binds } = await push({
        remote: { ...current, '_im360_servicename1_value@OData.Community.Display.V1.FormattedValue': 'Cloud' },
        serviceName: 'Cloud',
      }, { ...lookups, serviceNameId: 'service-duplicate' });
      expect(binds).toEqual([]);
    });

    it('does not copy an unchanged legacy vendor into the new vendor field', async () => {
      const { binds } = await push({
        remote: { ...current, _im360_primaryvendorid_value: null, _im360_primaryvendor_value: 'vendor-1' },
      });
      expect(binds).toEqual([]);
    });

    it('clears a removed secondary owner', async () => {
      const { body, binds } = await push({ secondaryOwnerId: null });
      expect(binds).toEqual(['im360_SecondaryOwner@odata.bind']);
      expect(body['im360_SecondaryOwner@odata.bind']).toBeNull();
    });

    it('does not write when the current record cannot be read', async () => {
      await expect(push({ readStatus: 403 })).rejects.toThrow('D365 read opportunity failed 403');
    });

    it('sends only the expiry date when nothing else changed', async () => {
      const first = await push({ estimatedRevenue: 100, bcn: '123', consolidationAcceptanceDate: '2026-01-01' });
      const remote = {
        ...current, ...first.body,
        im360_consolidationacceptancedate: '2026-01-01T00:00:00Z', estimatedclosedate: '2026-12-31',
      };
      const { body } = await push({ remote, estimatedRevenue: 100, bcn: '123', consolidationAcceptanceDate: '2026-01-01' });
      expect(body).toEqual({ estimatedclosedate: '2027-01-31' });
    });

    it('skips the write when nothing changed', async () => {
      const first = await push();
      const { fetchMock } = await push({ remote: { ...current, ...first.body } });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('names the sent fields when D365 rejects the update', async () => {
      await expect(push({ writeStatus: 403 })).rejects.toThrow(/failed 403: .*\[sent: .*estimatedclosedate/);
    });

    describe('when several vendors share the name', () => {
      const pushNew = async (primaryVendorIds: string[], linkable: string, deny = 'AppendToAccess') => {
        process.env.NEXT_PUBLIC_D365_BASE_URL = 'https://d365.example.com';
        const tried: string[] = [];
        vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
          const vendor = /im360_vendors\((.+?)\)/.exec(String(init?.body))?.[1] ?? '';
          tried.push(vendor);
          return vendor === linkable
            ? new Response(null, { status: 204, headers: { 'OData-EntityId': 'https://d365.example.com/opportunities(new-opp)' } })
            : new Response(`user does not have ${deny} right(s) for record with id ${vendor.toLowerCase()} of entity Vendor`, { status: 403 });
        }));
        const { getD365Adapter } = await import('../d365Adapter');
        const { createOpportunity } = await import('@/__tests__/mocks/factories');
        const opportunity = createOpportunity({ remoteId: null, status: 'Open', contactId: null, primaryVendor: 'MICROSOFT - AZURE' });
        const result = getD365Adapter().pushOpportunity('token', opportunity, options, { ...lookups, primaryVendorIds }, null);
        return { result, tried };
      };

      it('creates with the first one the user may link', async () => {
        const { result, tried } = await pushNew(['Vendor-A', 'vendor-b', 'vendor-c'], 'vendor-b');
        await expect(result).resolves.toBe('new-opp');
        expect(tried).toEqual(['Vendor-A', 'vendor-b']);
      });

      it('fails when the user may link none of them', async () => {
        const { result, tried } = await pushNew(['vendor-a', 'vendor-b'], 'none');
        await expect(result).rejects.toThrow(/failed 403: .*vendor-b.*\[vendors tried: 2\]/);
        expect(tried).toEqual(['vendor-a', 'vendor-b']);
      });

      it('does not try another vendor for an unrelated error', async () => {
        const { result, tried } = await pushNew(['vendor-a', 'vendor-b'], 'none', 'CreateAccess');
        await expect(result).rejects.toThrow('failed 403');
        expect(tried).toEqual(['vendor-a']);
      });
    });

    it('sends every lookup on create without reading first', async () => {
      const { binds, fetchMock } = await push({ remoteId: null });
      expect(binds).toHaveLength(7);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });
});
