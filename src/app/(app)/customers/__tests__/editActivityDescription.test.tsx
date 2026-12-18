import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/customers',
  useSearchParams: () => new URLSearchParams('id=c1&tab=activities&action=edit-activity&activityId=a1'),
}));
const colleagues = vi.hoisted(() => [{ id: 't1', name: 'Tom Stevens', email: null, photo: null }]);
vi.mock('@/hooks/useColleagues', () => ({ useColleagues: () => ({ colleagues, loading: false }) }));

import CustomerDetailClient from '../CustomerDetailClient';
import { useActivityStore } from '@/store/activityStore';
import { useCustomerStore } from '@/store/customerStore';
import { createActivity, createCustomer } from '@/__tests__/mocks/factories';

describe('editing only the subject of an activity', () => {
  it.each([
    ['a call stored as html', 'call', '<div>see <a href="https://a.be">link</a><br/>@Tom&nbsp;Stevens</div>'],
    ['an old plain-text meeting', 'meeting', 'line one\r\nask @Tom Stevens  <tom@x.be>\n'],
  ] as const)('keeps the description of %s exactly as stored', async (_name, type, description) => {
    useCustomerStore.setState({ customers: [createCustomer({ id: 'c1', name: 'Acme' })] });
    useActivityStore.setState({
      activities: [createActivity({ id: 'a1', customerId: 'c1', type, subject: 'Old subject', description })],
      currentCustomerId: 'c1',
    });
    render(<CustomerDetailClient customerId="c1" />);
    const subject = await screen.findByDisplayValue('Old subject');
    const box = await screen.findByRole('textbox', { name: 'Description' });
    await act(async () => box.focus());
    await userEvent.clear(subject);
    await userEvent.type(subject, 'New subject');
    await userEvent.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(useActivityStore.getState().activities[0].subject).toBe('New subject'));
    expect(useActivityStore.getState().activities[0].description).toBe(description);
  });
});
