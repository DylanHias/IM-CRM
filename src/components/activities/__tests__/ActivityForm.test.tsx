import { act, render, screen, waitFor, fireEvent } from '@testing-library/react';
import type { Editor } from '@tiptap/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ActivityForm } from '@/components/activities/ActivityForm';
import { useSettingsStore } from '@/store/settingsStore';
import { mockRouter } from '@/__tests__/setup';
import type { Contact } from '@/types/entities';

vi.mock('@/components/ui/DateTimePicker', () => ({
  DateTimePicker: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
    <input
      data-testid="datetime-picker"
      type="datetime-local"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  ),
}));

const mockCreateActivity = vi.fn();

const colleagues = vi.hoisted(() => [
  { id: 't1', name: 'Tom Stevens', email: null, photo: null },
  { id: 'w1', name: 'Warda Ait Hamou', email: null, photo: null },
]);
vi.mock('@/hooks/useColleagues', () => ({ useColleagues: () => ({ colleagues, loading: false }) }));

const descriptionEditor = () => (screen.getByLabelText(/description/i) as HTMLElement & { editor: Editor }).editor;
const insert = (content: Parameters<Editor['commands']['insertContent']>[0]) =>
  act(async () => {
    descriptionEditor().commands.insertContent(content);
  });

vi.mock('@/hooks/useActivities', () => ({
  useActivities: () => ({
    createActivity: mockCreateActivity,
  }),
}));

const mockNowDatetimeLocal = vi.fn(() => '2026-03-25T10:00');

vi.mock('@/lib/utils/dateUtils', () => ({
  todayISO: () => '2026-03-25',
  nowDatetimeLocal: (...args: unknown[]) => mockNowDatetimeLocal(...args),
  addHoursLocal: (dt: string, hours: number) => {
    const d = new Date(dt);
    d.setHours(d.getHours() + hours);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  },
  isoToDatetimeLocal: (iso: string) => iso ? iso.slice(0, 16) : '2026-03-25T10:00',
}));

const contacts: Contact[] = [
  {
    id: 'c1',
    customerId: 'cust-1',
    firstName: 'John',
    lastName: 'Doe',
    jobTitle: 'CTO',
    email: 'john@example.com',
    phone: null,
    isPrimary: true,
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
  },
];

const defaultProps = {
  customerId: 'cust-1',
  customerName: 'Acme Corp',
  contacts,
};

describe('ActivityForm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCreateActivity.mockResolvedValue(undefined);
  });

  it('renders customer name', () => {
    render(<ActivityForm {...defaultProps} />);
    expect(screen.getByText('Acme Corp')).toBeInTheDocument();
  });

  it('renders subject input', () => {
    render(<ActivityForm {...defaultProps} />);
    expect(screen.getByLabelText(/subject/i)).toBeInTheDocument();
  });

  it('renders description textarea', () => {
    render(<ActivityForm {...defaultProps} />);
    expect(screen.getByLabelText(/description/i)).toBeInTheDocument();
  });

  describe('description editor', () => {
    afterEach(() => useSettingsStore.getState().resetAll());

    it('submits a call description as plain text with a picked and a typed tag', async () => {
      useSettingsStore.getState().updateSetting('defaultActivityType', 'call');
      const user = userEvent.setup();
      render(<ActivityForm {...defaultProps} />);
      await user.type(screen.getByLabelText(/subject/i), 'Call');
      await insert([
        { type: 'text', text: 'asked ' },
        { type: 'mention', attrs: { id: 'w1', label: 'Warda Ait Hamou' } },
        { type: 'text', text: ' & @Tom Stevens <b>' },
      ]);
      await user.click(screen.getByRole('button', { name: /log activity/i }));
      await waitFor(() => expect(mockCreateActivity).toHaveBeenCalledTimes(1));
      expect(mockCreateActivity.mock.calls[0][0].description).toBe('asked @Warda Ait Hamou & @Tom Stevens <b>');
    });

    it('submits a meeting description as html', async () => {
      useSettingsStore.getState().updateSetting('defaultActivityType', 'meeting');
      const user = userEvent.setup();
      render(<ActivityForm {...defaultProps} />);
      await user.type(screen.getByLabelText(/subject/i), 'Meet');
      await insert([{ type: 'text', text: 'with @Tom Stevens' }]);
      await user.click(screen.getByRole('button', { name: /log activity/i }));
      await waitFor(() => expect(mockCreateActivity).toHaveBeenCalledTimes(1));
      expect(mockCreateActivity.mock.calls[0][0].description).toBe('<p>with @Tom Stevens</p>');
    });

    it('keeps the description, with line breaks, when the type changes', async () => {
      useSettingsStore.getState().updateSetting('defaultActivityType', 'call');
      const user = userEvent.setup();
      render(<ActivityForm {...defaultProps} />);
      await insert([
        { type: 'paragraph', content: [{ type: 'text', text: 'a < b' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'c' }] },
      ]);
      await user.click(screen.getByRole('button', { name: 'Note' }));
      await waitFor(() => expect(screen.getByLabelText(/description/i).innerHTML).toContain('<p>c</p>'));
      expect(screen.getByLabelText(/description/i).textContent).toBe('a < bc');
      await user.click(screen.getByRole('button', { name: 'Call' }));
      await waitFor(() => expect(screen.getByLabelText(/description/i).querySelectorAll('p')).toHaveLength(2));
      await user.type(screen.getByLabelText(/subject/i), 'S');
      await user.click(screen.getByRole('button', { name: /log activity/i }));
      await waitFor(() => expect(mockCreateActivity).toHaveBeenCalledTimes(1));
      expect(mockCreateActivity.mock.calls[0][0].description).toBe('a < b\nc');
  });

    it.each([
      ['Ask Tom <tom@x.be>', 'second line'],
      ['use <b> here', 'next'],
    ])('keeps %j exact from call to meeting and back', async (first, second) => {
      useSettingsStore.getState().updateSetting('defaultActivityType', 'call');
      const user = userEvent.setup();
      render(<ActivityForm {...defaultProps} />);
      await insert([
        { type: 'paragraph', content: [{ type: 'text', text: first }] },
        { type: 'paragraph', content: [{ type: 'text', text: second }] },
      ]);
      await user.click(screen.getByRole('button', { name: 'Meeting' }));
      await user.click(screen.getByRole('button', { name: 'Visit' }));
      await user.click(screen.getByRole('button', { name: 'Call' }));
      await user.type(screen.getByLabelText(/subject/i), 'S');
      await user.click(screen.getByRole('button', { name: /log activity/i }));
      await waitFor(() => expect(mockCreateActivity).toHaveBeenCalledTimes(1));
      expect(mockCreateActivity.mock.calls[0][0].description).toBe(`${first}\n${second}`);
    });
  });

  it('shows error styling and blocks submit when subject is empty', () => {
    render(<ActivityForm {...defaultProps} />);
    const submitButton = screen.getByRole('button', { name: /log activity/i });
    expect(submitButton).toBeEnabled();
    const form = submitButton.closest('form')!;
    fireEvent.submit(form);
    expect(mockCreateActivity).not.toHaveBeenCalled();
    expect(screen.getByText(/subject \*/i)).toHaveClass('text-rose-600');
  });

  it('submit button is enabled when subject has value', async () => {
    const user = userEvent.setup();
    render(<ActivityForm {...defaultProps} />);
    await user.type(screen.getByLabelText(/subject/i), 'Quarterly review');
    const submitButton = screen.getByRole('button', { name: /log activity/i });
    expect(submitButton).toBeEnabled();
  });

  it('cancel button calls router.back()', async () => {
    const user = userEvent.setup();
    render(<ActivityForm {...defaultProps} />);
    await user.click(screen.getByRole('button', { name: /cancel/i }));
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
  });

  it('calls createActivity on valid submit', async () => {
    const user = userEvent.setup();
    render(<ActivityForm {...defaultProps} />);
    await user.type(screen.getByLabelText(/subject/i), 'Demo call');
    await user.click(screen.getByRole('button', { name: /log activity/i }));

    await waitFor(() => {
      expect(mockCreateActivity).toHaveBeenCalledTimes(1);
    });

    expect(mockCreateActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        customerId: 'cust-1',
        subject: 'Demo call',
        type: 'meeting',
        contactId: null,
      }),
    );
  });

  it.each([
    ['goes back after a save', false, 1],
    ['does not go back when the form was already left', true, 0],
  ])('%s', async (_name, leave, times) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const { unmount } = render(<ActivityForm {...defaultProps} />);
      await user.type(screen.getByLabelText(/subject/i), 'Demo');
      await user.click(screen.getByRole('button', { name: /log activity/i }));
      await screen.findByText(/activity logged successfully/i);
      if (leave) unmount();
      vi.advanceTimersByTime(1500);
      expect(mockRouter.back).toHaveBeenCalledTimes(times);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows success message after successful submit', async () => {
    const user = userEvent.setup();
    render(<ActivityForm {...defaultProps} />);
    await user.type(screen.getByLabelText(/subject/i), 'Demo call');
    await user.click(screen.getByRole('button', { name: /log activity/i }));

    await waitFor(() => {
      expect(screen.getByText(/activity logged successfully/i)).toBeInTheDocument();
    });
  });

  it('shows error message on failure', async () => {
    mockCreateActivity.mockRejectedValueOnce(new Error('Network error'));
    const user = userEvent.setup();
    render(<ActivityForm {...defaultProps} />);
    await user.type(screen.getByLabelText(/subject/i), 'Demo call');
    await user.click(screen.getByRole('button', { name: /log activity/i }));

    await waitFor(() => {
      expect(screen.getByText('Network error')).toBeInTheDocument();
    });
  });

  it('activity type defaults to meeting', () => {
    useSettingsStore.getState().resetAll();
    render(<ActivityForm {...defaultProps} />);
    expect(screen.getByRole('button', { name: 'Meeting' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('activity type respects defaultActivityType setting', () => {
    useSettingsStore.getState().updateSetting('defaultActivityType', 'call');
    render(<ActivityForm {...defaultProps} />);
    expect(screen.getByRole('button', { name: 'Call' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('submit uses the configured default activity type', async () => {
    useSettingsStore.getState().updateSetting('defaultActivityType', 'note');
    const user = userEvent.setup();
    render(<ActivityForm {...defaultProps} />);
    await user.type(screen.getByLabelText(/subject/i), 'Quick note');
    await user.click(screen.getByRole('button', { name: /log activity/i }));

    await waitFor(() => {
      expect(mockCreateActivity).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'note' }),
      );
    });
  });

  it('date input defaults to today', () => {
    render(<ActivityForm {...defaultProps} />);
    const dateButton = screen.getByLabelText(/date/i);
    expect(dateButton).toHaveTextContent('25 Mar 2026');
  });

  it('meeting end time defaults to one hour after start', () => {
    useSettingsStore.getState().updateSetting('defaultActivityType', 'meeting');
    render(<ActivityForm {...defaultProps} />);
    const pickers = screen.getAllByTestId('datetime-picker');
    expect(pickers[0]).toHaveValue('2026-03-25T10:00');
    expect(pickers[1]).toHaveValue('2026-03-25T11:00');
  });

  it('moving start past end bumps end to start + 1h', () => {
    useSettingsStore.getState().updateSetting('defaultActivityType', 'meeting');
    render(<ActivityForm {...defaultProps} />);
    const pickers = screen.getAllByTestId('datetime-picker');
    // Start: 10:00, End: 11:00 — move start to 12:00 (past end)
    fireEvent.change(pickers[0], { target: { value: '2026-03-25T12:00' } });
    expect(pickers[1]).toHaveValue('2026-03-25T13:00');
  });

  it('moving start earlier than end leaves end unchanged', () => {
    useSettingsStore.getState().updateSetting('defaultActivityType', 'meeting');
    render(<ActivityForm {...defaultProps} />);
    const pickers = screen.getAllByTestId('datetime-picker');
    // Start: 10:00, End: 11:00 — move start to 09:00 (before end)
    fireEvent.change(pickers[0], { target: { value: '2026-03-25T09:00' } });
    expect(pickers[1]).toHaveValue('2026-03-25T11:00');
  });

  it('cannot set end time before start time', () => {
    useSettingsStore.getState().updateSetting('defaultActivityType', 'meeting');
    render(<ActivityForm {...defaultProps} />);
    const pickers = screen.getAllByTestId('datetime-picker');
    // Start: 10:00, End: 11:00 — try to move end to 09:00
    fireEvent.change(pickers[1], { target: { value: '2026-03-25T09:00' } });
    expect(pickers[1]).toHaveValue('2026-03-25T11:00');
  });
});
