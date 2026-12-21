import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/customers',
  useSearchParams: () => new URLSearchParams('id=c1'),
}));

import CustomerDetailClient from '../CustomerDetailClient';
import { useCustomerStore } from '@/store/customerStore';
import { useSettingsStore } from '@/store/settingsStore';
import { createCustomer } from '@/__tests__/mocks/factories';

afterEach(() => useSettingsStore.setState({ syncScopePowerBi: true }));

it('shows ARR in the customer header as unavailable while Power BI is off', () => {
  useSettingsStore.setState({ syncScopePowerBi: true });
  useCustomerStore.setState({ customers: [createCustomer({ id: 'c1', name: 'Acme', arr: 50000 })] });
  render(<CustomerDetailClient customerId="c1" />);
  const arr = () => screen.getByText('ARR').parentElement;
  expect(arr()).toHaveTextContent(/50[.\s]?000/);
  act(() => useSettingsStore.setState({ syncScopePowerBi: false }));
  expect(arr()).toHaveTextContent('Unavailable');
  expect(arr()).not.toHaveTextContent(/50[.\s]?000/);
});
