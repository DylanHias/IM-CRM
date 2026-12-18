import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createCustomer } from '@/__tests__/mocks/factories';
import { useRevenueStore } from '@/store/revenueStore';
import { useSettingsStore } from '@/store/settingsStore';
import { CustomerList } from '../CustomerList';

beforeEach(() => {
  useSettingsStore.setState({ syncScopePowerBi: true });
  useRevenueStore.setState({ byBcn: new Map(), byResellerAccount: new Map() });
});

describe('CustomerList', () => {
  it('shows ARR while Power BI is on and "Unavailable" while it is off', () => {
    const customers = [createCustomer({ name: 'Acme', arr: 50000 })];
    const { rerender } = render(<CustomerList customers={customers} selectedId={null} onSelect={vi.fn()} />);
    expect(screen.getByText(/€/)).toBeInTheDocument();
    expect(screen.queryByText('Unavailable')).not.toBeInTheDocument();

    useSettingsStore.setState({ syncScopePowerBi: false });
    rerender(<CustomerList customers={customers} selectedId={null} onSelect={vi.fn()} />);
    expect(screen.getByText('Unavailable')).toBeInTheDocument();
    expect(screen.queryByText(/€/)).not.toBeInTheDocument();
    expect(screen.getByText('Acme')).toBeInTheDocument();
  });
});
