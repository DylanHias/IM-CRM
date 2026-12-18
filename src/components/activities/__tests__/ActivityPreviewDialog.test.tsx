import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const colleagues = vi.hoisted(() => [
  { id: 't1', name: 'Tom Stevens', email: null, photo: null },
  { id: 'w1', name: 'Warda Ait Hamou', email: null, photo: null },
]);
vi.mock('@/hooks/useColleagues', () => ({ useColleagues: () => ({ colleagues, loading: false }) }));

import { ActivityPreviewDialog } from '@/components/activities/ActivityPreviewDialog';
import { createActivity } from '@/__tests__/mocks/factories';

const show = (overrides: Parameters<typeof createActivity>[0]) =>
  render(<ActivityPreviewDialog activity={createActivity(overrides)} onClose={vi.fn()} />);

describe('ActivityPreviewDialog description', () => {
  it('shows a call as plain text with line breaks and pills', () => {
    show({ type: 'call', description: 'spoke to @Tom Stevens\nand @Warda Ait Hamou' });
    expect(screen.getByLabelText('Tom Stevens')).toBeInTheDocument();
    const warda = screen.getByLabelText('Warda Ait Hamou');
    expect(warda.parentElement).toHaveClass('whitespace-pre-wrap');
    expect(warda.parentElement?.textContent).toContain('\nand ');
  });

  it('shows a meeting as formatted text with pills', () => {
    show({ type: 'meeting', description: '<p>met <strong>@Tom Stevens</strong></p>' });
    expect(screen.getByLabelText('Tom Stevens').closest('strong')).not.toBeNull();
  });

  it('keeps the line breaks of an old plain-text meeting', () => {
    show({ type: 'meeting', description: 'line one\nline two' });
    expect(screen.getByText('line one').tagName).toBe('P');
    expect(screen.getByText('line two').tagName).toBe('P');
  });

  it('shows a call that holds html as formatted text', () => {
    show({ type: 'call', description: '<p>hello @Warda Ait Hamou</p>' });
    expect(screen.getByLabelText('Warda Ait Hamou').closest('p')).not.toBeNull();
  });
});
