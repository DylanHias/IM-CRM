import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { createActivity, createOpportunity } from '@/__tests__/mocks/factories';
import type { MentionColleague } from '@/lib/mentions/mentionText';
import type { ActivityType } from '@/types/entities';

const colleagues: MentionColleague[] = vi.hoisted(() =>
  ['Renée Maes', 'Warda Ait', 'Warda Ait Hamou'].map((name) => ({ id: name, name, email: null, photo: null })),
);
vi.mock('@/hooks/useColleagues', () => ({
  useColleagues: () => ({ colleagues, loading: false }),
  getColleagues: async () => colleagues,
}));

import { MentionText } from '@/components/mentions/MentionText';
import { viewDescription } from '@/lib/mentions/descriptionFormat';
import { findMentionNotifications } from '@/lib/mentions/scanMentions';

type Kind = ActivityType | 'need';

// [kind, stored text, who must be found]
const CASES: [Kind, string, string[]][] = [
  ['call', 'ask @Renée Maes < 5', ['Renée Maes']],
  ['call', 'ask @Warda Ait\nHamou', ['Warda Ait Hamou']],
  ['call', '<p>hi</p><p>@Ren&eacute;e Maes</p>', ['Renée Maes']],
  ['call', 'ask @Ren&eacute;e Maes', []],
  ['meeting', '<p>hi</p><p>@Ren&#233;e&nbsp;Maes</p>', ['Renée Maes']],
  ['meeting', '<p>&#64;Renée Maes &commat;Warda Ait</p>', ['Renée Maes', 'Warda Ait']],
  ['meeting', '<p>@Renée</p><p>Maes</p>', []],
  ['meeting', '<p>@<b>Renée</b> Maes</p>', []],
  ['meeting', '<p>@Rene\u0301e Maes</p>', ['Renée Maes']],
  ['meeting', 'old plain\n@Renée Maes', ['Renée Maes']],
  ['meeting', 'old plain @Renée\nMaes', []],
  ['visit', '<ul><li>@Warda Ait Hamou</li><li>@Warda Ait</li></ul>', ['Warda Ait Hamou', 'Warda Ait']],
  ['note', '<pre>@Warda Ait Hamou</pre>', ['Warda Ait Hamou']],
  ['note', '<p>x</p><style>@Renée Maes</style><script>"@Renée Maes"</script><textarea>@Renée Maes</textarea>', []],
  ['note', '<p>jan@Renée Maes @Renée Maesen @renée maes</p>', []],
  ['need', 'ask @Renée\r\nMaes', ['Renée Maes']],
  ['need', '<p>@Ren&eacute;e Maes</p>', []],
];

describe('the scan finds a person exactly when their pill is shown', () => {
  it.each(CASES)('%s: %j', (kind, text, expected) => {
    const view = kind === 'need' ? { text, mode: 'plain' as const } : viewDescription(kind, text);
    render(<MentionText {...view} />);
    for (const me of colleagues) {
      const shown = screen.queryAllByRole('img', { name: me.name }).length > 0;
      const found = findMentionNotifications({
        activities: kind === 'need' ? [] : [createActivity({ type: kind, description: text, remoteId: 'r' })],
        opportunities: kind === 'need' ? [createOpportunity({ customerNeed: text, remoteId: 'r' })] : [],
        me,
        colleagues,
      });
      expect([me.name, shown, found.length > 0]).toEqual([me.name, expected.includes(me.name), shown]);
    }
  });
});
