import { beforeEach, expect, it, vi } from 'vitest';

const alertOwner = vi.hoisted(() => vi.fn(async () => true));
const notifyError = vi.hoisted(() => vi.fn());
const db = vi.hoisted(() => ({ phone: null as any, insertError: null as any }));

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: (name: string) => {
      const q: any = {};
      for (const m of ['select', 'eq', 'order', 'limit', 'update']) q[m] = () => q;
      q.insert = () => ({ select: () => ({ single: async () => ({ data: db.insertError ? null : { id: 'msg-1' }, error: db.insertError }) }) });
      q.single = async () => (name === 'phone_numbers' ? db.phone : { data: null, error: null });
      q.maybeSingle = q.single;
      return q;
    },
  }),
}));
vi.mock('../_shared/notify', () => ({ alertOwner, notifyError }));
vi.mock('../_shared/verify-signatures', () => ({ verifyTwilioSignature: () => 'valid' }));
vi.mock('../_shared/chats-sync', () => ({ appendChatMessage: vi.fn() }));
vi.mock('../_shared/setup-workspace', () => ({ ensureWorkspaceForUser: async () => null }));

import { testHandler } from '../twilio-inbound-sms';

const run = (Body = 'Do you fix boilers?') => testHandler({
  httpMethod: 'POST', headers: {},
  body: new URLSearchParams({ From: '+15125550100', To: '+15125550199', Body, MessageSid: 'SM1' }).toString(),
} as any, {} as any, vi.fn()) as Promise<any>;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('TWILIO_AUTH_TOKEN', 'x');
  vi.stubEnv('URL', 'https://boltcall.test');
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200 })));
  Object.assign(db, { phone: { data: { user_id: 'u1', workspace_id: 'w1' }, error: null }, insertError: null });
});

it('a failed number lookup is an error, not a text that belongs to nobody', async () => {
  db.phone = { data: null, error: { code: '57P01', message: 'connection reset' } };
  expect((await run()).statusCode).toBe(500);
  expect(notifyError).toHaveBeenCalled();
});

it('a text to a number no business owns is reported', async () => {
  db.phone = { data: null, error: { code: 'PGRST116', message: 'no rows' } };
  expect((await run()).statusCode).toBe(200);
  expect(notifyError).toHaveBeenCalled();
});

it('a text that cannot be saved gets no AI reply, so the owner is told', async () => {
  db.insertError = { message: 'insert failed' };
  await run();
  expect(fetch).not.toHaveBeenCalled();
  expect(alertOwner).toHaveBeenCalledWith(expect.anything(), 'u1', expect.stringContaining('+15125550100'), expect.arrayContaining([expect.stringContaining('boilers')]), { urgent: true });
});

it('waits for the AI responder and reports a refusal', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 401 })));
  await run();
  expect(notifyError).toHaveBeenCalledWith(expect.stringContaining('AI responder'), expect.anything(), expect.anything());
});
