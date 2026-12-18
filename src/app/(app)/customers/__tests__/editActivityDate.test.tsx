import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/customers',
  useSearchParams: () => new URLSearchParams('id=c1&tab=activities&action=edit-activity&activityId=a1'),
}));
vi.mock('@/hooks/useColleagues', () => ({ useColleagues: () => ({ colleagues: [], loading: false }) }));
vi.mock('@/components/ui/DatePicker', () => ({
  DatePicker: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
    <input data-testid="date" value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));

import CustomerDetailClient from '../CustomerDetailClient';
import { useActivityStore } from '@/store/activityStore';
import { useCustomerStore } from '@/store/customerStore';
import { createActivity, createCustomer } from '@/__tests__/mocks/factories';

const saved = () => useActivityStore.getState().activities[0];
const openForm = async (type: 'call' | 'note' | 'meeting', occurredAt: string) => {
  useCustomerStore.setState({ customers: [createCustomer({ id: 'c1', name: 'Acme' })] });
  useActivityStore.setState({
    activities: [createActivity({ id: 'a1', customerId: 'c1', type, subject: 'Old subject', startTime: null, occurredAt })],
    currentCustomerId: 'c1',
  });
  render(<CustomerDetailClient customerId="c1" />);
  const subject = await screen.findByDisplayValue('Old subject');
  await userEvent.type(subject, ' changed');
};
const save = async () => {
  await userEvent.click(screen.getByRole('button', { name: /^Save/ }));
  await waitFor(() => expect(saved().subject).toBe('Old subject changed'));
};

describe('editing an activity without touching its date', () => {
  beforeEach(() => {
    vi.stubEnv('TZ', 'Europe/Brussels');
    expect(new Date('2026-12-17T23:30:00Z').getHours()).toBe(0);
  });
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ['call', '2026-12-17T14:25:36.000Z', '2026-12-17'],
    ['note', '2026-12-17T14:25:36.000Z', '2026-12-17'],
    ['call', '2026-12-17T23:30:00.000Z', '2026-12-18'], // half past midnight here
    ['call', '2026-12-17T22:59:59.000Z', '2026-12-17'],
    ['call', '2026-12-17T00:00:00.000Z', '2026-12-17'],
  ] as const)('keeps the time of a %s at %s, shown as %s', async (type, occurredAt, shown) => {
    await openForm(type, occurredAt);
    expect(screen.getByTestId('date')).toHaveValue(shown);
    await save();
    expect(saved().occurredAt).toBe(occurredAt);
  });

  it('keeps the seconds of a meeting', async () => {
    await openForm('meeting', '2026-12-17T14:25:36.000Z');
    await save();
    expect(saved().occurredAt).toBe('2026-12-17T14:25:36.000Z');
  });

  it('saves another date when it is chosen', async () => {
    await openForm('call', '2026-12-17T14:25:36.000Z');
    await userEvent.clear(screen.getByTestId('date'));
    await userEvent.type(screen.getByTestId('date'), '2026-12-16');
    await save();
    expect(saved().occurredAt).toBe('2026-12-16T00:00:00.000Z');
  });
});
