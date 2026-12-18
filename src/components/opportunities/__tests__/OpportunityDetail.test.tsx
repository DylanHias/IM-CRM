import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const colleagues = vi.hoisted(() => [
  { id: 't1', name: 'Tom Stevens', email: null, photo: null },
  { id: 'w1', name: 'Warda Ait Hamou', email: null, photo: null },
]);
vi.mock('@/hooks/useColleagues', () => ({ useColleagues: () => ({ colleagues, loading: false }) }));
vi.mock('@/hooks/useActivities', () => ({ useActivities: () => ({ activities: [] }) }));

import { OpportunityDetail } from '@/components/opportunities/OpportunityDetail';
import { createOpportunity } from '@/__tests__/mocks/factories';

describe('OpportunityDetail customer need', () => {
  it('shows tagged colleagues as pills and keeps line breaks', () => {
    const o = createOpportunity({ customerNeed: 'need @Tom Stevens\nask @Warda Ait Hamou' });
    render(<OpportunityDetail opportunity={o} companyName="Acme" onEdit={vi.fn()} onCloseAs={vi.fn()} />);
    expect(screen.getByLabelText('Tom Stevens')).toBeInTheDocument();
    const warda = screen.getByLabelText('Warda Ait Hamou');
    expect(warda.parentElement).toHaveClass('whitespace-pre-wrap');
    expect(warda.parentElement?.textContent).toContain('\nask ');
  });
});
