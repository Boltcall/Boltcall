import { beforeEach, expect, it, vi } from 'vitest';

const alertOwner = vi.hoisted(() => vi.fn(async () => true));
const notifyError = vi.hoisted(() => vi.fn());
const db = vi.hoisted(() => ({ agent: null as any, config: {} as any, scheduleError: null as any, writes: [] as string[] }));

function table(name: string) {
  const row = () => {
    if (name === 'agents') return db.agent;
    if (name === 'business_features') return { data: { missed_call_config: db.config }, error: null };
    return { data: null, error: null };
  };
  const q: any = {};
  for (const m of ['select', 'eq', 'or', 'in', 'is', 'gte', 'order', 'limit', 'update']) q[m] = () => q;
  q.single = async () => row();
  q.maybeSingle = async () => row();
  q.then = (resolve: any) => resolve({ data: [], error: null });
  q.insert = () => {
    db.writes.push(name);
    const error = name === 'scheduled_messages' ? db.scheduleError : null;
    return { select: () => ({ single: async () => ({ data: { id: 'lead-1' }, error }) }), then: (r: any) => r({ error }) };
  };
  return q;
}

vi.mock('../_shared/token-utils', () => ({ getServiceSupabase: () => ({ from: table }), getSupabase: () => ({ from: table }) }));
vi.mock('../_shared/notify', () => ({ alertOwner, notifyError }));
vi.mock('../_shared/fire-webhooks', () => ({ fireWebhooks: vi.fn() }));
vi.mock('../_shared/verify-signatures', () => ({ verifyRetellSignature: () => 'ok' }));

import { testHandler } from '../retell-webhook';

const run = (event: string, call: object) => testHandler({
  httpMethod: 'POST', headers: {},
  body: JSON.stringify({ event, call: { call_id: 'c1', agent_id: 'agent_1', direction: 'inbound', from_number: '+15125550100', call_status: 'ended', ...call } }),
} as any, {} as any, vi.fn()) as Promise<any>;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true })));
  Object.assign(db, { agent: { data: { user_id: 'u1' }, error: null }, config: {}, scheduleError: null, writes: [] });
});

it.each([['answered', 60000], ['missed', 2000]])('%s call: a failed owner lookup returns 500 so Retell sends the call again', async (_kind, duration_ms) => {
  db.agent = { data: null, error: { message: 'connection reset' } };
  expect((await run('call_ended', { duration_ms })).statusCode).toBe(500);
});

it('answered call to an agent that no account owns is reported', async () => {
  db.agent = { data: null, error: null };
  expect((await run('call_ended', { duration_ms: 60000 })).statusCode).toBe(200);
  expect(notifyError).toHaveBeenCalled();
});

it('missed call with text-back off: the owner is told once per call', async () => {
  await run('call_ended', { duration_ms: 2000 });
  await run('call_analyzed', { duration_ms: 2000 });
  expect(alertOwner).toHaveBeenCalledTimes(1);
  expect((alertOwner.mock.calls[0] as any[]).slice(1, 3)).toEqual(['u1', 'Missed call: +15125550100']);
});

it('missed call whose text-back could not be queued: the owner is told', async () => {
  db.config = { enabled: true };
  db.scheduleError = { message: 'insert failed' };
  await run('call_ended', { duration_ms: 2000 });
  expect(alertOwner).toHaveBeenCalledTimes(1);
});

it('missed call with a queued text-back sends no owner alert', async () => {
  db.config = { enabled: true };
  await run('call_ended', { duration_ms: 2000 });
  expect(db.writes).toContain('scheduled_messages');
  expect(alertOwner).not.toHaveBeenCalled();
});
