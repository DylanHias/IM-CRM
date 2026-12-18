import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSettingsStore } from '@/store/settingsStore';
import { executeDaxQuery } from '../client';

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset().mockResolvedValue(new Response(JSON.stringify({ results: [{ tables: [{ rows: [{ a: 1 }] }] }] })));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  useSettingsStore.setState({ syncScopePowerBi: true });
});

describe('executeDaxQuery', () => {
  it('sends the query while Power BI is on', async () => {
    useSettingsStore.setState({ syncScopePowerBi: true });
    await expect(executeDaxQuery('tok', null, 'ds', 'EVALUATE x')).resolves.toEqual({ rows: [{ a: 1 }] });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('sends nothing while Power BI is off', async () => {
    useSettingsStore.setState({ syncScopePowerBi: false });
    await expect(executeDaxQuery('tok', null, 'ds', 'EVALUATE x')).rejects.toThrow('Power BI is turned off in Settings › Sync.');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
