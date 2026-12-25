import { expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => db }));
vi.mock('../_shared/runtime-compat', () => ({ withLegacyHandler: (h: unknown) => h }));
vi.mock('../_shared/agency-runner-auth', () => ({ authorizeRunner: () => ({ ok: true }) }));
vi.mock('../_shared/notify', () => ({ notifyError: vi.fn() }));
vi.mock('../_shared/twilio-from-number', () => ({ resolveTwilioFromNumber: () => 'fixture' }));
import { testHandler } from '../sequence-processor';

it('defers a failed cursor without blocking other leads or counting stale jobs', async () => {
  const rows = ['failed', 'stale', 'call'].map(id => ({ id, user_id: 'owner', current_step: 2 }));
  const query = {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), lte: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue({ data: rows }),
    update: vi.fn().mockReturnThis(),
  };
  const agent = {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: { retell_agent_id: 'agent' } }),
  };
  db.from.mockImplementation(table => table === 'agents' ? agent : query);
  db.rpc.mockResolvedValueOnce({ error: new Error('fixture failure') })
    .mockResolvedValueOnce({ data: 'skipped' }).mockResolvedValueOnce({ data: 'needs_call' })
    .mockResolvedValueOnce({ data: 'completed' });
  const res = await testHandler({ httpMethod: 'POST' } as any, {} as any, vi.fn());
  expect(JSON.parse(res!.body)).toEqual({ failed: 1, processed: 1, completed: 1 });
  expect(query.eq).toHaveBeenCalledWith('followup_sequences.is_active', true);
  expect(query.update).toHaveBeenCalledOnce();
  expect(query.eq).toHaveBeenCalledWith('current_step', 2);
  expect(query.eq).toHaveBeenCalledWith('id', 'failed');
  expect(db.rpc).toHaveBeenLastCalledWith('advance_followup', {
    p_id: 'call', p_cursor: 2, p_call: { agent_id: 'agent', from_number: 'fixture' },
  });
});
