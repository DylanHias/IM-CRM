import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FollowUpPreviewDialog } from '../FollowUpPreviewDialog';
import { createFollowUp } from '@/__tests__/mocks/factories';

describe('FollowUpPreviewDialog', () => {
  it.each([false, true])('shows a Sync error badge when sending failed (completed: %s)', (completed) => {
    render(<FollowUpPreviewDialog followUp={createFollowUp({ syncStatus: 'error', completed })} onClose={vi.fn()} />);
    expect(screen.getByText('Sync error')).toBeInTheDocument();
  });

  const showDescription = (description: string) => {
    render(<FollowUpPreviewDialog followUp={createFollowUp({ description })} onClose={vi.fn()} />);
    return screen.getByText('Description').nextElementSibling as HTMLElement;
  };

  it('shows a description from Dynamics without its handlers and scripts', () => {
    const box = showDescription('<p>hi <b>there</b></p><img src="https://x.be/a.png" onerror="alert(1)"><script>alert(2)</script>');
    expect(box.querySelector('b')).toHaveTextContent('there');
    expect(box.querySelector('img')).not.toBeNull();
    expect(box.innerHTML).not.toMatch(/onerror|alert/);
  });

  it.each(['<p>one</p><p>two</p>', 'one\ntwo'])('keeps the lines of %j apart', (description) => {
    const lines = Array.from(showDescription(description).querySelectorAll('p')).map((p) => p.textContent);
    expect(lines).toEqual(['one', 'two']);
  });

  it('keeps a line break inside a paragraph', () => {
    expect(showDescription('<p>one<br>two</p>').querySelector('p br')).not.toBeNull();
  });
});
