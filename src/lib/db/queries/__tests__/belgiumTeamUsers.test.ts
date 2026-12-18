import { expect, it, vi } from 'vitest';

const row = (id: string, name: string) => ({ id, name, email: null, job_title: null, synced_at: '' });
vi.mock('@/lib/db/client', () => ({
  getDb: async () => ({ select: async () => [row('s1', '# Svc-CRMTest2'), row('u1', 'Hias, Dylan')] }),
}));

import { queryAllBelgiumTeamUsers } from '@/lib/db/queries/belgiumTeamUsers';

it('leaves out service accounts', async () => {
  expect((await queryAllBelgiumTeamUsers()).map((u) => u.id)).toEqual(['u1']);
});
