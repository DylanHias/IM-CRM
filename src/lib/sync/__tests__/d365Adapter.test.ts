import { describe, it, expect, beforeEach, vi, afterAll, afterEach } from 'vitest';
import { formatDisplayName } from '@/lib/utils/nameUtils';
import { richHtmlToEditorHtml, splitMentions, type MentionColleague } from '@/lib/mentions/mentionText';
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

describe('mentions through Dynamics', () => {
  const tom: MentionColleague = { id: 't1', name: 'Tom Stevens', email: null, photo: null };
  const customerId = 'cust-1';
  const originalEnv = { ...process.env };
  const json = (body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status: 200, headers });

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...originalEnv, NEXT_PUBLIC_D365_BASE_URL: 'https://d365.example.com' };
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    process.env = originalEnv;
  });

  /** Pushes a record through the real adapter and returns the body that went to Dynamics. */
  const push = async (run: (adapter: ID365AdapterLike) => Promise<unknown>) => {
    let sent: Record<string, unknown> = {};
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === 'POST' || init?.method === 'PATCH') {
          sent = JSON.parse(init.body as string);
          return json({}, { 'OData-EntityId': 'https://d365.example.com/api/data/v9.2/x(abc)' });
        }
        return json({ value: [{ ReferencingEntityNavigationPropertyName: 'nav' }] });
      }),
    );
    const { getD365Adapter } = await import('../d365Adapter');
    await run(getD365Adapter());
    return sent;
  };

  /** Feeds a record to the real pull mapping. */
  const pull = async <T,>(run: (adapter: ID365AdapterLike) => Promise<T[]>, record: Record<string, unknown>) => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ value: [record] })));
    const { getD365Adapter } = await import('../d365Adapter');
    const [mapped] = await run(getD365Adapter());
    return mapped;
  };

  type ID365AdapterLike = ReturnType<typeof import('../d365Adapter').getD365Adapter>;

  const rich = '<p>hi @Tom Stevens and more</p>';
  const plain = 'hi @Tom Stevens and more';
  const variants: Array<[string, (v: string) => string]> = [
    ['as pushed', (v) => v],
    ['with &nbsp;', (v) => v.replace('Tom Stevens', 'Tom&nbsp;Stevens')],
    ['with a non-breaking space', (v) => v.replace('Tom Stevens', 'Tom\u00a0Stevens')],
    ['with a wrapped line', (v) => v.replace('Tom Stevens', 'Tom\r\nStevens')],
  ];

  const cases = [
    {
      name: 'call',
      value: plain,
      isRich: false,
      field: 'description',
      send: (a: ID365AdapterLike) =>
        a.pushActivity('t', createActivityFor('call', plain), 'user-1'),
      receive: async (a: ID365AdapterLike, value: string) =>
        (await pull(
          (ad) => ad.fetchPhoneCalls('t', new Set([customerId])),
          { activityid: 'a1', subject: 's', description: value, _im360_account_value: customerId, statecode: 1, createdon: 'x', modifiedon: 'x' },
        )).description,
    },
    {
      name: 'meeting',
      value: rich,
      isRich: true,
      field: 'description',
      send: (a: ID365AdapterLike) => a.pushActivity('t', createActivityFor('meeting', rich), 'user-1'),
      receive: async (_a: ID365AdapterLike, value: string) =>
        (await pull(
          (ad) => ad.fetchAppointments('t', new Set([customerId])),
          { activityid: 'a1', subject: 's', description: value, _im360_account_value: customerId, statecode: 1, createdon: 'x', modifiedon: 'x' },
        )).description,
    },
    {
      name: 'note',
      value: rich,
      isRich: true,
      field: 'notetext',
      send: (a: ID365AdapterLike) => a.pushActivity('t', createActivityFor('note', rich)),
      receive: async (_a: ID365AdapterLike, value: string) =>
        (await pull(
          (ad) => ad.fetchAnnotations('t', new Set([customerId])),
          { annotationid: 'n1', subject: 's', notetext: value, _objectid_value: customerId, createdon: 'x', modifiedon: 'x' },
        )).description,
    },
    {
      name: 'opportunity customerNeed',
      value: plain,
      isRich: false,
      field: 'customerneed',
      send: async (a: ID365AdapterLike) => {
        const { createOpportunity } = await import('@/__tests__/mocks/factories');
        const optionValues = Object.fromEntries(
          ['stage', 'sellType', 'opportunityType', 'recordType', 'source', 'singleOrCrossSell', 'awsPartnerType', 'awsServiceType', 'apnTagging', 'endUserType', 'supportType', 'migrationType', 'publicSectorSegment'].map((k) => [k, null]),
        ) as unknown as Parameters<ID365AdapterLike['pushOpportunity']>[2];
        return a.pushOpportunity(
          't',
          createOpportunity({ customerId, customerNeed: plain }),
          optionValues,
          { primaryVendorIds: [], serviceNameId: null, countryId: null, currencyId: null },
        );
      },
      receive: async (_a: ID365AdapterLike, value: string) =>
        (await pull(
          (ad) => ad.fetchOpportunities('t', new Set([customerId]), new Set(['owner-1'])),
          { opportunityid: 'o1', name: 'n', statecode: 0, customerneed: value, _parentaccountid_value: customerId, createdon: 'x', modifiedon: 'x' },
        )).customerNeed,
    },
  ];

  function createActivityFor(type: 'call' | 'meeting' | 'note', description: string) {
    return {
      id: 'local-1', customerId, contactId: null, type, subject: 's', description,
      occurredAt: '2026-01-01T10:00:00Z', startTime: null, activityStatus: 'open' as const, direction: null,
      createdById: 'u', createdByName: 'U', syncStatus: 'pending' as const, remoteId: null, source: 'local' as const,
      createdAt: 'x', updatedAt: 'x',
    };
  }

  it('tags a multi-part name after a sync', async () => {
    const warda: MentionColleague = { id: 'w1', name: formatDisplayName('Ait Hamou, Warda'), email: null, photo: null };
    const value = '<p>hi @Warda Ait Hamou!</p>';
    const sent = await push((a) => a.pushActivity('t', createActivityFor('meeting', value), 'user-1'));
    expect(sent.description).toBe(value);
    for (const back of [value, value.replace(/ /g, '&nbsp;'), value.replace('Warda Ait', 'Warda\r\nAit')]) {
      const pulled = await pull(
        (ad) => ad.fetchAppointments('t', new Set([customerId])),
        { activityid: 'a1', subject: 's', description: back, _im360_account_value: customerId, statecode: 1, createdon: 'x', modifiedon: 'x' },
      );
      expect(richHtmlToEditorHtml(pulled.description as string, [warda])).toContain('data-id="w1"');
    }
  });

  describe.each(cases)('$name', ({ value, isRich, field, send, receive }) => {
    // an html entity only exists in html fields
    it.each(variants.filter(([label]) => isRich || label !== 'with &nbsp;'))('is tagged again after a sync, %s', async (_label, vary) => {
      const sent = await push(send);
      expect(sent[field]).toBe(value);
      const pulled = await receive(undefined as unknown as ID365AdapterLike, vary(sent[field] as string));
      expect(pulled).toBeTruthy();
      const text = isRich ? richHtmlToEditorHtml(pulled as string, [tom]) : (pulled as string);
      const found = isRich
        ? text.includes('data-type="mention"') && text.includes('data-id="t1"')
        : splitMentions(text, [tom]).some((s) => s.kind === 'mention');
      expect(found).toBe(true);
    });
  });
});

describe('last editor on pulled records', () => {
  type ID365AdapterLike = ReturnType<typeof import('../d365Adapter').getD365Adapter>;
  const customerId = 'cust-1';
  const originalEnv = { ...process.env };
  const editedBy = {
    _modifiedby_value: 'u-9',
    '_modifiedby_value@OData.Community.Display.V1.FormattedValue': 'Ait Hamou, Warda',
  };
  const base = { subject: 's', _im360_account_value: customerId, statecode: 1, createdon: 'x', modifiedon: 'x' };
  const fetchers = [
    { name: 'call', record: { activityid: 'a1', ...base }, run: (a: ID365AdapterLike) => a.fetchPhoneCalls('t', new Set([customerId])) },
    { name: 'meeting', record: { activityid: 'a1', ...base }, run: (a: ID365AdapterLike) => a.fetchAppointments('t', new Set([customerId])) },
    { name: 'note', record: { annotationid: 'n1', subject: 's', _objectid_value: customerId, createdon: 'x', modifiedon: 'x' }, run: (a: ID365AdapterLike) => a.fetchAnnotations('t', new Set([customerId])) },
    { name: 'opportunity', record: { opportunityid: 'o1', name: 'n', statecode: 0, _parentaccountid_value: customerId, createdon: 'x', modifiedon: 'x' }, run: (a: ID365AdapterLike) => a.fetchOpportunities('t', new Set([customerId]), new Set(['owner-1'])) },
  ];

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...originalEnv, NEXT_PUBLIC_D365_BASE_URL: 'https://d365.example.com' };
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    process.env = originalEnv;
  });

  const pullWithUrl = async (run: (a: ID365AdapterLike) => Promise<Array<Record<string, unknown>>>, record: Record<string, unknown>) => {
    const fetchMock = vi.fn(async (_url: string) => new Response(JSON.stringify({ value: [record] }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const { getD365Adapter } = await import('../d365Adapter');
    const [mapped] = await run(getD365Adapter());
    return { mapped, url: decodeURIComponent(fetchMock.mock.calls[0][0]) };
  };

  describe.each(fetchers)('$name', ({ record, run }) => {
    it('asks Dynamics for the last editor', async () => {
      const { url } = await pullWithUrl(run as never, record);
      expect(url).toMatch(/\$select=[^&]*_modifiedby_value/);
    });

    it('maps the last editor, flipping "Last, First"', async () => {
      const { mapped } = await pullWithUrl(run as never, { ...record, ...editedBy });
      expect(mapped.modifiedById).toBe('u-9');
      expect(mapped.modifiedByName).toBe('Warda Ait Hamou');
    });

    it('maps an absent last editor to null', async () => {
      const { mapped } = await pullWithUrl(run as never, record);
      expect(mapped.modifiedById).toBeNull();
      expect(mapped.modifiedByName).toBeNull();
    });
  });
});

describe('deactivating a contact', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv('NEXT_PUBLIC_D365_BASE_URL', 'https://d365.example.com');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  const deactivate = async (status: number) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('refused', { status })));
    const { getD365Adapter } = await import('../d365Adapter');
    return getD365Adapter().deleteContact('t', 'p1');
  };

  it('is finished when Dynamics refuses it, and says so in the log', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(deactivate(403)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('contacts(p1)'));
  });

  it.each([400, 401, 500])('rejects on %i', async (status) => {
    await expect(deactivate(status)).rejects.toThrow(`deactivate contact failed ${status}`);
  });
});
