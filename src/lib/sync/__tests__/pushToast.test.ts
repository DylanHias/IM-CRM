import { beforeEach, describe, expect, it, vi } from 'vitest';

const toast = vi.hoisted(() => ({ loading: vi.fn(() => 't1'), success: vi.fn(), error: vi.fn(), dismiss: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

import { notifyPush } from '@/lib/sync/pushToast';

describe('notifyPush', () => {
  beforeEach(() => vi.clearAllMocks());

  it('says nothing about a record that was deleted meanwhile', async () => {
    const onSuccess = vi.fn();
    await notifyPush(async () => ({ deleted: true }), { entity: 'call', action: 'updated', onSuccess });
    expect(toast.dismiss).toHaveBeenCalledWith('t1');
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it('still reports a failed push', async () => {
    await notifyPush(async () => ({ error: 'refused' }), { entity: 'call', action: 'updated' });
    expect(toast.error).toHaveBeenCalledWith('Could not push call to Dynamics 365', { id: 't1', description: 'refused' });
    expect(toast.dismiss).not.toHaveBeenCalled();
  });
});
