import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { useSettingsStore } from '@/store/settingsStore';

vi.mock('@/lib/auth/authHelpers', () => ({
  // Power BI is switched off while the token is being fetched.
  getAccessToken: async () => {
    useSettingsStore.setState({ syncScopePowerBi: false });
    return 'tok';
  },
}));

import { PowerBiDiscovery } from '../PowerBiDiscovery';

afterEach(() => {
  vi.unstubAllGlobals();
  useSettingsStore.setState({ syncScopePowerBi: true });
});

it('sends no probe once Power BI is switched off', async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  useSettingsStore.setState({ syncScopePowerBi: true });
  render(<PowerBiDiscovery />);
  await userEvent.click(screen.getByRole('button', { name: 'Run discovery' }));
  await waitFor(() => expect(screen.getAllByText('disabled').length).toBeGreaterThan(0));
  expect(fetchMock).not.toHaveBeenCalled();
});
