import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const queryUsers = vi.hoisted(() => vi.fn());
vi.mock('@/lib/db/queries/belgiumTeamUsers', () => ({ queryAllBelgiumTeamUsers: queryUsers }));

import { MentionEditor } from '@/components/mentions/MentionEditor';
import { MentionMenu } from '@/components/mentions/MentionMenu';
import { MentionText } from '@/components/mentions/MentionText';
import { NotificationBell } from '@/components/layout/NotificationBell';
import { getColleagues, invalidateColleagues } from '@/hooks/useColleagues';
import { useNotificationStore } from '@/store/notificationStore';

const user = (id: string, name: string) => ({ id, name, email: null, jobTitle: null });
const users = [user('t1', 'Stevens, Tom'), user('a1', 'Peeters, Ann')];
const circle = (root: HTMLElement, initials: string) => within(root).getByText(initials);
const colour = (root: HTMLElement, initials: string) => circle(root, initials).style.backgroundColor;
const tagColour = async (name: string, initials: string) => {
  const { unmount } = render(<MentionText mode="plain" text={`@${name}`} />);
  const found = colour(await screen.findByLabelText(name), initials);
  unmount();
  return found;
};
const bellRow = async (authorId: string, authorName: string | null) => {
  useNotificationStore.setState({
    items: [{
      id: 'n1', entityType: 'activity', entityId: 'x', customerId: 'c1', title: 'Call', snippet: null,
      authorId, authorName, createdAt: new Date().toISOString(), readAt: null,
    }],
    unread: 1,
    load: async () => {},
  });
  render(<NotificationBell />);
  await userEvent.click(screen.getByRole('button', { name: /notifications/i }));
  return screen.findByRole('menuitem', { name: /tagged (you )?on/ });
};

describe('the colour of a colleague', () => {
  beforeEach(() => {
    queryUsers.mockReset().mockResolvedValue(users);
    invalidateColleagues();
  });

  it('is the same in a tag, the editor, the @ menu and the bell, with white initials', async () => {
    const tag = await tagColour('Tom Stevens', 'TS');
    expect(tag).toMatch(/^rgb/);

    const editor = render(<MentionEditor mode="plain" value="@Tom Stevens" onChange={() => {}} />);
    await waitFor(() => expect(colour(editor.container, 'TS')).toBe(tag));
    editor.unmount();

    const menu = render(
      <MentionMenu
        listId="l" items={await getColleagues()} activeIndex={0} emptyText="" contextElement={document.body}
        onActiveIndexChange={() => {}} onPick={() => {}} onClose={() => {}}
      />,
    );
    const option = screen.getByRole('option', { name: 'Tom Stevens', hidden: true });
    expect(colour(option, 'TS')).toBe(tag);
    expect(circle(option, 'TS')).toHaveStyle({ color: 'rgb(255, 255, 255)' });
    menu.unmount();

    const row = await bellRow('t1', 'Tom Stevens');
    await waitFor(() => expect(colour(row, 'TS')).toBe(tag));
  });

  it('differs between colleagues', async () => {
    expect(await tagColour('Tom Stevens', 'TS')).not.toBe(await tagColour('Ann Peeters', 'AP'));
  });

  it('stays the same after a restart, in whatever order the colleagues are stored', async () => {
    const before = await tagColour('Tom Stevens', 'TS');
    queryUsers.mockResolvedValue([...users].reverse());
    invalidateColleagues();
    expect(await tagColour('Tom Stevens', 'TS')).toBe(before);
  });

  it('is neutral for someone who is no longer in the list', async () => {
    const row = await bellRow('gone', 'Old Colleague');
    expect(colour(row, 'OC')).toBe('');
    expect(circle(row, 'OC')).toHaveClass('bg-muted');
  });

  it('is neutral for an unknown author', async () => {
    const row = await bellRow('gone', null);
    expect(row.querySelector('.bg-muted svg')).toBeInTheDocument();
    expect(row.querySelector('[style*="background"]')).toBeNull();
  });
});
