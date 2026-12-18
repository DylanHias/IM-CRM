import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRouter } from 'next/navigation';
import type { AppNotification } from '@/lib/db/queries/notifications';

const findRecord = vi.hoisted(() => vi.fn());
const notify = vi.hoisted(() => vi.fn());
vi.mock('@/lib/db/queries/notifications', () => ({ queryNotificationRecord: findRecord }));
vi.mock('@/lib/notify', () => ({ notify }));
vi.mock('@/hooks/useColleagues', () => ({ useColleagues: () => ({ colleagues: [], loading: false }) }));

import { NotificationBell } from '../NotificationBell';
import { useNotificationStore } from '@/store/notificationStore';
import { useActivityStore } from '@/store/activityStore';
import { useOpportunityListStore } from '@/store/opportunityListStore';
import { onDataEvent } from '@/lib/dataEvents';

const create = (over: Partial<AppNotification> = {}): AppNotification => ({
  id: 'n1',
  entityType: 'activity',
  entityId: 'a1',
  customerId: 'c1',
  title: 'Meeting · Acme',
  snippet: 'please check the quote',
  authorId: 'u1',
  authorName: 'Tom Stevens',
  createdAt: new Date().toISOString(),
  readAt: null,
  ...over,
});

const load = vi.fn();
const markRead = vi.fn();
const markAllRead = vi.fn();
const remove = vi.fn();
const seed = (items: AppNotification[], unread = items.length) =>
  useNotificationStore.setState({ items, unread, load, markRead, markAllRead, remove });

const bell = () => screen.getByRole('button', { name: /notifications/i });
const open = async () => {
  await userEvent.click(bell());
  await screen.findByRole('menu');
};
const clickRow = async () => {
  await open();
  await userEvent.click(screen.getByRole('menuitem', { name: /tagged you on/ }));
};

describe('NotificationBell', () => {
  beforeEach(() => {
    [load, markRead, markAllRead, remove].forEach((fn) => fn.mockReset().mockResolvedValue(undefined));
    notify.mockReset();
    findRecord.mockReset().mockResolvedValue({ customerId: 'c1' });
    vi.mocked(useRouter().push).mockClear();
    useOpportunityListStore.setState({ selectedId: null });
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('loads on mount', () => {
    seed([]);
    render(<NotificationBell />);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it.each([[1, '1'], [12, '12'], [99, '99'], [120, '99+']])('shows a badge for %i unread', (unread, text) => {
    seed([], unread);
    render(<NotificationBell />);
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(bell()).toHaveAccessibleName(`Notifications, ${unread} unread`);
  });

  it('has no badge without unread notifications', () => {
    seed([], 0);
    render(<NotificationBell />);
    expect(bell()).toHaveAccessibleName('Notifications');
    expect(bell()).toHaveTextContent('');
  });

  it('lists who tagged you and where', async () => {
    seed([create()]);
    render(<NotificationBell />);
    await open();
    const row = screen.getByRole('menuitem', { name: /tagged you on/ });
    expect(row).toHaveTextContent('Tom Stevens tagged you on Meeting · Acme');
    expect(row).toHaveTextContent('please check the quote');
    expect(row).toHaveTextContent('Today');
    expect(row).toHaveTextContent('Unread');
  });

  it('a read row is not marked unread', async () => {
    seed([create({ readAt: '2026-12-01T00:00:00.000Z' })], 0);
    render(<NotificationBell />);
    await open();
    expect(screen.getByRole('menuitem', { name: /tagged you on/ })).not.toHaveTextContent('Unread');
  });

  it('does not name a colleague when the author is unknown, it can be the user', async () => {
    seed([create({ authorId: null, authorName: null })]);
    render(<NotificationBell />);
    await open();
    const row = screen.getByRole('menuitem', { name: /tagged on/ });
    expect(row).toHaveTextContent(/^You were tagged on Meeting · Acme/);
  });

  // jsdom has no layout, so this only guards the classes that make it work
  it('keeps long texts inside the menu and scrolls only the list', async () => {
    seed([create({ snippet: 'x'.repeat(140) })]);
    render(<NotificationBell />);
    await open();
    const list = screen.getByRole('group').parentElement;
    expect(list).toHaveClass('grid-cols-[minmax(0,1fr)]', 'min-h-0', 'overflow-y-auto');
    expect(screen.getByRole('menu')).toHaveClass('flex', 'flex-col', 'overflow-hidden');
    expect(screen.getByRole('menu')).not.toHaveClass('overflow-y-auto');
    expect(screen.getByText(/tagged you on/)).toHaveClass('break-words');
  });

  it('shows an empty state', async () => {
    seed([]);
    render(<NotificationBell />);
    await open();
    expect(screen.getByText('No mentions yet')).toBeInTheDocument();
  });

  it('opens the tagged activity, with fresh activities', async () => {
    seed([create()]);
    useActivityStore.setState({ currentCustomerId: 'c1' });
    render(<NotificationBell />);
    await clickRow();
    expect(markRead).toHaveBeenCalledWith('n1');
    expect(findRecord).toHaveBeenCalledWith('activity', 'a1');
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith('/customers?id=c1&tab=activities&activity=a1'));
    expect(useActivityStore.getState().currentCustomerId).toBeNull();
  });

  it('opens the same notification again', async () => {
    seed([create()]);
    render(<NotificationBell />);
    await clickRow();
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
    await clickRow();
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledTimes(2));
  });

  it('opens the tagged opportunity, reloading an already open pipeline', async () => {
    const events = vi.fn();
    const stop = onDataEvent(events);
    seed([create({ entityType: 'opportunity', entityId: 'o1', title: 'Opportunity · Acme' })]);
    render(<NotificationBell />);
    await clickRow();
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith('/opportunities'));
    expect(useOpportunityListStore.getState().selectedId).toBe('o1');
    expect(events).toHaveBeenCalledWith(expect.objectContaining({ entity: 'opportunity' }));
    stop();
  });

  it.each([
    ['is gone', null],
    ['has no customer', { customerId: null }],
  ])('tells the user when the record %s, and still marks it read', async (_n, record) => {
    findRecord.mockResolvedValue(record);
    seed([create()]);
    render(<NotificationBell />);
    await clickRow();
    await waitFor(() => expect(notify).toHaveBeenCalledWith('This item no longer exists', { critical: true }));
    expect(markRead).toHaveBeenCalledWith('n1');
    expect(useRouter().push).not.toHaveBeenCalled();
  });

  it('logs and reports a failed lookup instead of calling the record gone', async () => {
    findRecord.mockRejectedValue(new Error('db'));
    seed([create()]);
    render(<NotificationBell />);
    await clickRow();
    await waitFor(() => expect(notify).toHaveBeenCalledWith('Could not open this item', { severity: 'error' }));
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('[mention]'), expect.any(Error));
    expect(useRouter().push).not.toHaveBeenCalled();
  });

  it('marks everything read without closing the menu', async () => {
    seed([create()]);
    render(<NotificationBell />);
    await open();
    await userEvent.click(screen.getByRole('menuitem', { name: 'Mark all read' }));
    expect(markAllRead).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('menu')).toBeInTheDocument();
  });

  it('marks one read without opening it or closing the menu', async () => {
    seed([create(), create({ id: 'n2', title: 'Call · Beta' })]);
    render(<NotificationBell />);
    await open();
    await userEvent.click(screen.getByRole('menuitem', { name: 'Mark as read: Call · Beta' }));
    expect(markRead.mock.calls).toEqual([['n2']]);
    expect(useRouter().push).not.toHaveBeenCalled();
    expect(screen.getByRole('menu')).toBeInTheDocument();
  });

  it('removes one without opening it or closing the menu', async () => {
    seed([create(), create({ id: 'n2', title: 'Call · Beta', readAt: '2026-12-01T00:00:00.000Z' })], 1);
    render(<NotificationBell />);
    await open();
    expect(screen.queryByRole('menuitem', { name: 'Mark as read: Call · Beta' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('menuitem', { name: 'Remove: Call · Beta' }));
    expect(remove.mock.calls).toEqual([['n2']]);
    expect(markRead).not.toHaveBeenCalled();
    expect(useRouter().push).not.toHaveBeenCalled();
    expect(screen.getByRole('menu')).toBeInTheDocument();
  });

  it('cannot mark all read when nothing is unread', async () => {
    seed([create({ readAt: '2026-12-01T00:00:00.000Z' })], 0);
    render(<NotificationBell />);
    await open();
    expect(screen.getByRole('menuitem', { name: 'Mark all read' })).toHaveAttribute('aria-disabled', 'true');
  });
});
