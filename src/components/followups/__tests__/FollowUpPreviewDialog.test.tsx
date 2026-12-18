import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FollowUpPreviewDialog } from '../FollowUpPreviewDialog';
import { createFollowUp } from '@/__tests__/mocks/factories';

describe('FollowUpPreviewDialog', () => {
  it.each([false, true])('shows a Sync error badge when sending failed (completed: %s)', (completed) => {
    render(<FollowUpPreviewDialog followUp={createFollowUp({ syncStatus: 'error', completed })} onClose={vi.fn()} />);
    expect(screen.getByText('Sync error')).toBeInTheDocument();
  });
});
