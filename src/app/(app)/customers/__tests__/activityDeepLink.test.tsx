import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const nav = vi.hoisted(() => ({ query: '', replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: nav.replace }),
  usePathname: () => '/customers',
  useSearchParams: () => new URLSearchParams(nav.query),
}));

import CustomerDetailClient from '../CustomerDetailClient';
import { useActivityStore } from '@/store/activityStore';
import { useCustomerStore } from '@/store/customerStore';
import { createActivity, createCustomer } from '@/__tests__/mocks/factories';

const activity = createActivity({ id: 'a1', customerId: 'c1', type: 'call', subject: 'Quarterly review' });
const LINK = 'id=c1&tab=activities&activity=a1';

const dialog = () => screen.queryByRole('dialog', { name: /Quarterly review/ });

describe('activity deep link', () => {
  beforeEach(() => {
    nav.query = LINK;
    nav.replace.mockReset();
    useCustomerStore.setState({ customers: [createCustomer({ id: 'c1', name: 'Acme' })] });
    useActivityStore.setState({ activities: [], currentCustomerId: 'c1' });
  });

  const loadActivities = () => act(() => useActivityStore.setState({ activities: [activity], currentCustomerId: 'c1' }));

  it('opens the preview once the activities are loaded, then cleans the address', async () => {
    render(<CustomerDetailClient customerId="c1" />);
    expect(dialog()).not.toBeInTheDocument();
    expect(nav.replace).not.toHaveBeenCalled();
    loadActivities();
    await waitFor(() => expect(dialog()).toBeInTheDocument());
    expect(nav.replace).toHaveBeenCalledWith('/customers?id=c1&tab=activities');
  });

  it('stays closed after closing, and opens again on a second click, also from another tab', async () => {
    const view = render(<CustomerDetailClient customerId="c1" />);
    loadActivities();
    await waitFor(() => expect(dialog()).toBeInTheDocument());
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(dialog()).not.toBeInTheDocument());

    // the address still holds the link: a data change must not reopen it
    act(() => useActivityStore.setState({ activities: [{ ...activity }] }));
    expect(dialog()).not.toBeInTheDocument();

    nav.query = 'id=c1&tab=activities';
    view.rerender(<CustomerDetailClient customerId="c1" />);
    await userEvent.click(screen.getByRole('tab', { name: /Overview/ }));

    nav.query = LINK;
    view.rerender(<CustomerDetailClient customerId="c1" />);
    await waitFor(() => expect(dialog()).toBeInTheDocument());
  });
});
