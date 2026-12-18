import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { AppNotification } from '@/lib/db/queries/notifications';
import type { MentionColleague } from '@/lib/mentions/mentionText';

const getColleagues = vi.fn();
const insert = vi.fn();
const localTexts = vi.fn();
const records = vi.fn();
const notify = vi.fn();

vi.mock('@/hooks/useColleagues', () => ({ getColleagues: () => getColleagues() }));
vi.mock('@/lib/db/queries/notifications', () => ({
  insertNotificationIfAbsent: (n: AppNotification) => insert(n),
  queryLocalMentionTexts: () => localTexts(),
  queryRecordsByRemoteId: (type: string, ids: string[]) => records(type, ids),
}));
vi.mock('@/lib/notify', () => ({ notify: (...a: unknown[]) => notify(...a) }));

import { findMentionNotifications, scanMentionsAfterPull } from '@/lib/mentions/scanMentions';
import { formatDisplayName } from '@/lib/utils/nameUtils';
import { useSyncStore } from '@/store/syncStore';
import { useAuthStore } from '@/store/authStore';
import { createActivity, createOpportunity } from '@/__tests__/mocks/factories';
import type { Activity, Opportunity } from '@/types/entities';

const person = (id: string, raw: string): MentionColleague => ({
  id, name: formatDisplayName(raw), email: null, photo: null,
});
const dylan = person('me', 'Hias, Dylan');
const tom = person('tom', 'Stevens, Tom');
const renee = person('renee', 'Maes, Renée');
const warda = person('warda', 'Ait Hamou, Warda');
const wardaAit = person('warda2', 'Ait, Warda');
const colleagues = [dylan, tom, renee, warda, wardaAit];

const activity = (description: string | null, over: Partial<Activity> = {}) =>
  createActivity({
    remoteId: 'r1', description, createdById: 'tom', createdByName: 'Stevens, Tom',
    modifiedById: 'tom', modifiedByName: 'Tom Stevens', ...over,
  });
const opportunity = (customerNeed: string, over: Partial<Opportunity> = {}) =>
  createOpportunity({ remoteId: 'o1', customerNeed, modifiedById: 'tom', modifiedByName: 'Tom Stevens', ...over });

const find = (
  activities: Activity[],
  me: { id: string | null; name: string } = dylan,
  opportunities: Opportunity[] = [],
  list = colleagues,
) => findMentionNotifications({ activities, opportunities, me, colleagues: list });

describe('findMentionNotifications', () => {
  it('finds a tag by a colleague', () => {
    expect(find([activity('<p>with @Dylan Hias</p>')])).toEqual([
      {
        entityType: 'activity', remoteId: 'r1', typeLabel: 'Meeting', snippet: 'with @Dylan Hias',
        authorId: 'tom', authorName: 'Tom Stevens', own: false,
      },
    ]);
  });

  it('finds a tag in customer need', () => {
    expect(find([], dylan, [opportunity('ask @Dylan Hias')])).toEqual([
      expect.objectContaining({ entityType: 'opportunity', remoteId: 'o1', typeLabel: 'Opportunity' }),
    ]);
  });

  it.each([
    ['last edited by me', { modifiedById: 'me', modifiedByName: 'Dylan Hias' }],
    ['created by me, editor unknown', { modifiedById: null, modifiedByName: null, createdById: 'me' }],
  ])('marks a record %s as own, without author', (_n, over) => {
    expect(find([activity('<p>@Dylan Hias</p>', over)])).toEqual([
      expect.objectContaining({ own: true, authorId: null, authorName: null }),
    ]);
  });

  it('falls back to the formatted creator as author', () => {
    const [n] = find([activity('<p>@Dylan Hias</p>', { modifiedById: undefined, modifiedByName: undefined })]);
    expect(n).toMatchObject({ authorId: 'tom', authorName: 'Tom Stevens' });
  });

  it('has no author when nobody is known', () => {
    const over = { modifiedById: null, modifiedByName: null, createdById: '', createdByName: 'Unknown' };
    expect(find([activity('<p>@Dylan Hias</p>', over)])[0]).toMatchObject({ authorId: null, authorName: null });
  });

  it("does not take the adapter's placeholder for a name", () => {
    const over = { modifiedById: null, modifiedByName: null, createdById: 'x', createdByName: 'Unknown' };
    expect(find([activity('@Dylan Hias', over)])[0]).toMatchObject({ authorId: 'x', authorName: null });
  });

  it('recognises own edits by name when my id is unknown', () => {
    const me = { id: null, name: 'Dylan Hias' };
    expect(find([activity('@Dylan Hias', { modifiedById: 'me', modifiedByName: 'Dylan Hias' })], me)[0].own).toBe(true);
    const created = { modifiedById: null, modifiedByName: null, createdById: 'me', createdByName: 'Hias, Dylan' };
    expect(find([activity('@Dylan Hias', created)], me)[0].own).toBe(true);
    expect(find([activity('@Dylan Hias')], me)[0].own).toBe(false);
  });

  it('ignores longer names, missing text and records without a remote id', () => {
    expect(find([activity('@Dylan Hiass'), activity(null), activity('@Dylan Hias', { remoteId: null })])).toEqual([]);
  });

  it('keeps short and long names apart', () => {
    const long = [activity('<p>@Warda Ait Hamou</p>')];
    const short = [activity('<p>@Warda Ait</p>')];
    expect(find(long, warda)).toHaveLength(1);
    expect(find(long, wardaAit)).toEqual([]);
    expect(find(short, wardaAit)).toHaveLength(1);
    expect(find(short, warda)).toEqual([]);
  });

  it('notifies both people with the same full name', () => {
    const twin = { ...dylan, id: 'me2' };
    const list = [dylan, twin, tom];
    expect(find([activity('@Dylan Hias')], dylan, [], list)).toHaveLength(1);
    expect(find([activity('@Dylan Hias')], twin, [], list)).toHaveLength(1);
  });

  it('finds me when I am not in the colleague list', () => {
    expect(find([activity('@Dylan Hias')], dylan, [], [tom])).toHaveLength(1);
    expect(find([activity('@Dylan Hias')], dylan, [], [])).toHaveLength(1);
  });

  it.each([
    ['separate blocks and a named entity', '<p>hi</p><p>@Ren&eacute;e Maes</p>', renee, 'hi @Renée Maes'],
    ['a numeric entity', '<p>@Ren&#233;e Maes</p>', renee, '@Renée Maes'],
    ['an encoded at sign', '<p>&#64;Dylan Hias</p>', dylan, '@Dylan Hias'],
    ['a non-breaking space', '@Dylan&nbsp;Hias<br>x', dylan, '@Dylan Hias x'],
    ['a wrapped name in html', '<p>a @Dylan\r\n Hias</p>', dylan, 'a @Dylan Hias'],
    ['inline formatting', '<p>wo<b>rd</b> <i>@Dylan Hias</i></p>', dylan, 'word @Dylan Hias'],
    ['an old plain meeting', 'a\n@Dylan Hias', dylan, 'a @Dylan Hias'],
  ])('reads %s', (_n, description, me, snippet) => {
    expect(find([activity(description)], me).map((n) => n.snippet)).toEqual([snippet]);
  });

  it('reads calls and customer need as plain text, wrapped names included', () => {
    expect(find([activity('a < b\nask @Dylan\r\nHias', { type: 'call' })])).toEqual([
      expect.objectContaining({ typeLabel: 'Call', snippet: 'a < b ask @Dylan Hias' }),
    ]);
    expect(find([], dylan, [opportunity('ask @Dylan\nHias')])).toHaveLength(1);
  });

  it('reads a call that holds html as html', () => {
    expect(find([activity('<p>hi</p><p>@Dylan&nbsp;Hias</p>', { type: 'call' })])[0].snippet).toBe('hi @Dylan Hias');
  });

  it('ignores text the view never shows', () => {
    expect(find([activity('<p>x</p><style>@Dylan Hias</style><textarea>@Dylan Hias</textarea>')])).toEqual([]);
  });

  describe('snippet', () => {
    const snippet = (text: string) => find([activity(text, { type: 'call' })])[0].snippet;

    it('starts at the beginning when the tag is early', () => {
      const s = snippet(`@Dylan Hias ${'word '.repeat(60)}`);
      expect(s.startsWith('@Dylan Hias word')).toBe(true);
      expect(s.length).toBeLessThanOrEqual(140);
    });

    it.each(['word '.repeat(80), 'x'.repeat(400) + ' '])('contains a tag far into the text', (before) => {
      for (const after of ['', ' end'.repeat(80)]) {
        const s = snippet(`${before}@Dylan Hias${after}`);
        expect(s).toContain('@Dylan Hias');
        expect(s.length).toBeLessThanOrEqual(140);
      }
    });

    it('never splits an emoji', () => {
      for (const pad of ['', 'x']) {
        const s = snippet(`${pad}${'😀'.repeat(150)} @Dylan Hias ${pad}${'😀'.repeat(150)}`);
        expect(s).toContain('@Dylan Hias');
        expect(s.length).toBeLessThanOrEqual(140);
        expect(s).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/);
      }
    });
  });
});

describe('scanMentionsAfterPull', () => {
  const inserted = () => insert.mock.calls.map((c) => c[0] as AppNotification);
  const tagged = (n: number) =>
    Array.from({ length: n }, (_, i) => activity('<p>@Dylan Hias</p>', { remoteId: `r${i}` }));
  const scan = (activities: Activity[], silent = false, opportunities: Opportunity[] = [], includeLocal = false) =>
    scanMentionsAfterPull({ activities, opportunities, silent, includeLocal });
  let error: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    error = vi.spyOn(console, 'error').mockImplementation(() => {});
    getColleagues.mockReset().mockResolvedValue(colleagues);
    insert.mockReset().mockResolvedValue(true);
    localTexts.mockReset().mockResolvedValue([]);
    notify.mockReset();
    records.mockReset().mockImplementation(async (_type: string, ids: string[]) =>
      new Map(ids.map((id) => [id, { id: `local-${id}`, customerId: 'c1', customerName: 'Acme' }])),
    );
    useSyncStore.setState({ callerD365UserId: 'me' });
    useAuthStore.setState({ account: null });
  });
  afterEach(() => error.mockRestore());

  it('stores the local id and toasts who tagged me on what', async () => {
    expect(await scan(tagged(1))).toBe(1);
    expect(inserted()).toEqual([
      {
        id: expect.any(String), entityType: 'activity', entityId: 'local-r0', customerId: 'c1',
        title: 'Meeting · Acme', snippet: '@Dylan Hias', authorId: 'tom', authorName: 'Tom Stevens',
        createdAt: expect.any(String), readAt: null,
      },
    ]);
    expect(notify.mock.calls).toEqual([['Tom Stevens tagged you', { description: 'Meeting · Acme' }]]);
    expect(localTexts).not.toHaveBeenCalled();
  });

  it('looks up opportunities separately', async () => {
    await scan(tagged(1), false, [opportunity('@Dylan Hias')]);
    expect(records.mock.calls).toEqual([['activity', ['r0']], ['opportunity', ['o1']]]);
    expect(inserted().map((n) => n.title)).toEqual(['Meeting · Acme', 'Opportunity · Acme']);
  });

  it('uses just the type without a customer name, and a neutral author', async () => {
    records.mockResolvedValue(new Map([['r0', { id: 'l', customerId: 'c1', customerName: null }]]));
    const over = { remoteId: 'r0', modifiedById: null, modifiedByName: null, createdById: '', createdByName: 'Unknown' };
    await scan([activity('@Dylan Hias', over)]);
    expect(notify.mock.calls).toEqual([['A colleague tagged you', { description: 'Meeting' }]]);
  });

  it('silent: stores as read, no toast', async () => {
    expect(await scan(tagged(2), true)).toBe(2);
    for (const n of inserted()) expect(n.readAt).toBe(n.createdAt);
    expect(notify).not.toHaveBeenCalled();
  });

  it('stores a match on my own edit as read, without toast or author', async () => {
    await scan([activity('@Dylan Hias', { modifiedById: 'me', modifiedByName: 'Dylan Hias' })]);
    expect(inserted()).toEqual([expect.objectContaining({ authorId: null, authorName: null, readAt: expect.any(String) })]);
    expect(notify).not.toHaveBeenCalled();
  });

  it('a failed local scan reports failure but keeps the pulled matches', async () => {
    localTexts.mockRejectedValue(new Error('db'));
    expect(await scan(tagged(1), true, [], true)).toBeNull();
    expect(insert).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('[mention]'), expect.any(Error));
  });

  it('collapses more than 3 toasts into one', async () => {
    await scan(tagged(3));
    expect(notify).toHaveBeenCalledTimes(3);
    notify.mockReset();
    await scan(tagged(5));
    expect(notify.mock.calls).toEqual([['5 new mentions']]);
  });

  it('gives nothing for a record that was already stored', async () => {
    insert.mockResolvedValue(false);
    expect(await scan(tagged(1))).toBe(0);
    expect(notify).not.toHaveBeenCalled();
  });

  it('skips records that do not exist locally', async () => {
    records.mockResolvedValue(new Map());
    expect(await scan(tagged(1))).toBe(0);
    expect(insert).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/^\[mention\].*activity r0/));
  });

  it('uses the signed-in account name when I am not in the list', async () => {
    getColleagues.mockResolvedValue([tom]);
    useAuthStore.setState({
      account: { homeAccountId: 'h', environment: 'e', tenantId: 't', username: 'u', localAccountId: 'l', name: 'Hias, Dylan' },
    });
    expect(await scan(tagged(1))).toBe(1);
  });

  it('reports that it cannot run when nobody is signed in', async () => {
    useSyncStore.setState({ callerD365UserId: null });
    expect(await scan(tagged(1))).toBe('cannot-run');
    expect(error).toHaveBeenCalledWith(expect.stringContaining('[mention]'));
  });

  it('never throws, and logs', async () => {
    getColleagues.mockRejectedValue(new Error('db'));
    expect(await scan(tagged(1))).toBeNull();
    expect(error).toHaveBeenCalledWith(expect.stringContaining('[mention]'), expect.any(Error));
  });

  it('one failed row does not lose the others', async () => {
    insert.mockRejectedValueOnce(new Error('locked'));
    expect(await scan(tagged(2))).toBeNull();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('[mention]'), expect.any(Error));
  });
});
