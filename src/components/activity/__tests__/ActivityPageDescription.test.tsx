import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const data = vi.hoisted(() => ({ activities: [] as unknown[] }));
const colleagues = vi.hoisted(() => [
  { id: 't1', name: 'Tom Stevens', email: null, photo: null },
  { id: 'w1', name: 'Warda Ait Hamou', email: null, photo: null },
]);
vi.mock('@/hooks/useColleagues', () => ({ useColleagues: () => ({ colleagues, loading: false }) }));
vi.mock('@/lib/utils/offlineUtils', () => ({ isTauriApp: () => true }));
vi.mock('@/lib/db/queries/activities', () => ({ queryAllActivities: async () => data.activities }));
vi.mock('@/lib/db/queries/followups', () => ({ queryAllFollowUps: async () => [], queryFollowUpsByUser: async () => [] }));
vi.mock('@/lib/db/queries/opportunities', () => ({ queryAllOpportunities: async () => [] }));
vi.mock('@/lib/db/queries/customers', () => ({ queryCustomerIdNameMap: async () => new Map() }));

import { ActivityPage } from '../ActivityPage';
import { createActivity } from '@/__tests__/mocks/factories';

const show = async (overrides: Parameters<typeof createActivity>[0]) => {
  data.activities = [createActivity(overrides)];
  render(<ActivityPage mode="timeline" />);
  return screen.findByLabelText('Warda Ait Hamou');
};

describe('ActivityPage description', () => {
  it('shows a call as plain text with line breaks and a multi-part name pill', async () => {
    const pill = await show({ type: 'call', description: 'spoke\nto @Warda Ait Hamou' });
    expect(pill.parentElement).toHaveClass('whitespace-pre-wrap');
    expect(pill.parentElement?.textContent).toMatch(/^spoke\nto /);
  });

  it('shows a meeting as formatted text with a pill', async () => {
    const pill = await show({ type: 'meeting', description: '<ul><li>@Warda Ait Hamou</li></ul>' });
    expect(pill.closest('li')).not.toBeNull();
  });
});
