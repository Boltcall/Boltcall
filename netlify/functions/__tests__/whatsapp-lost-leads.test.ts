import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const n = vi.hoisted(() => ({ alertOwner: vi.fn(async () => true), notifyError: vi.fn(), notifyInfo: vi.fn() }));
const chatCompletion = vi.hoisted(() => vi.fn());
const h = vi.hoisted(() => ({ writes: [] as any[], answer: (_table: string, _calls: any): any => undefined }));
const db = vi.hoisted(() => ({
  from(table: string) {
    const calls: any = {};
    const q: any = new Proxy({}, {
      get: (_, op: string) => {
        if (op === 'then') return (ok: any, bad: any) => Promise.resolve(h.answer(table, calls) ?? { data: null, error: null }).then(ok, bad);
        return (...args: any[]) => {
          calls[op] = args;
          if (['insert', 'upsert', 'update', 'delete'].includes(op)) h.writes.push({ table, op, row: args[0] });
          return q;
        };
      },
    });
    return q;
  },
}));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => db }));
vi.mock('../_shared/token-utils', () => ({ getServiceSupabase: () => db, deductTokens: vi.fn(), TOKEN_COSTS: { whatsapp_ai_draft: 1, whatsapp_sent: 1 } }));
vi.mock('../_shared/notify', () => n);
vi.mock('../_shared/azure-ai', () => ({ chatCompletion }));
vi.mock('../_shared/agent-context', () => ({ buildAgentContext: async () => ({}) }));
vi.mock('../_shared/lead-linking', () => ({ findOrCreateLead: async () => ({ id: 'lead-1', isNew: true }) }));

import { createHmac } from 'node:crypto';
import { testHandler as webhook } from '../whatsapp-webhook';
import { testHandler as responder } from '../whatsapp-ai-responder';
import { testHandler as send } from '../whatsapp-send';

let web: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.clearAllMocks();
  h.writes = [];
  for (const [k, v] of Object.entries({ WHATSAPP_APP_SECRET: 'app', INTERNAL_API_SECRET: 'int', SUPABASE_SERVICE_KEY: 'k', URL: 'https://x.test' })) vi.stubEnv(k, v);
  web = vi.fn(async () => new Response('{}'));
  vi.stubGlobal('fetch', web);
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

// ── webhook ──

const deliver = (value: any) => {
  const body = JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: 'pn', display_phone_number: '15550001111' }, ...value } }] }] });
  return (webhook as any)({ httpMethod: 'POST', headers: { 'x-hub-signature-256': `sha256=${createHmac('sha256', 'app').update(body).digest('hex')}` }, body }, {});
};
const receive = (text: string) => deliver({ messages: [{ id: 'wa-1', from: '15125550100', text: { body: text } }] });
const inboxAnswers = (over: Record<string, any> = {}) => {
  h.answer = (table, c) => over[table] ?? (table === 'whatsapp_settings' ? { data: { user_id: 'u1' }, error: null } : table === 'whatsapp_conversations' && c.insert ? { data: { id: 'msg-1' }, error: null } : undefined);
};
const dbDown = { data: null, error: { code: '57014', message: 'timeout' } };

it('an ordinary message is saved and gets an AI reply', async () => {
  inboxAnswers();
  expect((await receive('Can you come today?')).statusCode).toBe(200);
  expect(web).toHaveBeenCalledTimes(1);
  expect(h.writes.some((w) => w.table === 'sms_optouts')).toBe(false);
});

it.each(['whatsapp_settings', 'whatsapp_conversations'])('a database error on %s asks Meta to send the message again', async (table) => {
  inboxAnswers({ [table]: dbDown });
  expect((await receive('Can you come today?')).statusCode).toBe(500);
  expect(web).not.toHaveBeenCalled();
});

it('a resend of a saved message is accepted without a second reply', async () => {
  inboxAnswers({ whatsapp_conversations: { data: null, error: { code: '23505' } } });
  expect((await receive('Can you come today?')).statusCode).toBe(200);
  expect(web).not.toHaveBeenCalled();
});

it('STOP is recorded in the SMS format and gets no AI reply', async () => {
  inboxAnswers();
  await receive('Stop');
  expect(h.writes).toContainEqual({ table: 'sms_optouts', op: 'upsert', row: expect.objectContaining({ phone: '+15125550100' }) });
  expect(web).not.toHaveBeenCalled();
});

it('START undoes a STOP and gets no AI reply, like on SMS', async () => {
  inboxAnswers();
  let removed: any;
  const base = h.answer;
  h.answer = (table, c) => { if (table === 'sms_optouts' && c.delete) removed = c.eq; return base(table, c); };
  await receive('START');
  expect(removed).toEqual(['phone', '+15125550100']);
  expect(web).not.toHaveBeenCalled();
});

it('switched off in settings: the message is saved but the AI does not answer', async () => {
  inboxAnswers({ whatsapp_settings: { data: { user_id: 'u1', is_enabled: false }, error: null } });
  expect((await receive('Can you come today?')).statusCode).toBe(200);
  expect(h.writes).toContainEqual({ table: 'whatsapp_conversations', op: 'insert', row: expect.objectContaining({ body: 'Can you come today?' }) });
  expect(web).not.toHaveBeenCalled();
});

const failedDelivery = () => deliver({ statuses: [{ id: 'wa-out', status: 'failed', errors: [{ title: 'Message undeliverable' }] }] });

it('a reply WhatsApp could not deliver: the owner is told once', async () => {
  let status = 'sent';
  h.answer = (table, c) => {
    if (table !== 'whatsapp_conversations' || !c.update) return undefined;
    const rows = c.neq?.[1] === status ? [] : [{ user_id: 'u1', to_number: '15125550100', body: 'Sure, today at 4.' }];
    status = 'failed';
    return { data: c.select ? rows : null, error: null };
  };
  await failedDelivery();
  await failedDelivery();
  expect(n.alertOwner).toHaveBeenCalledTimes(1);
  const [, userId, , lines] = n.alertOwner.mock.calls[0] as any[];
  expect(userId).toBe('u1');
  expect(lines.join(' ')).toContain('Message undeliverable');
});

it('a failed delivery that could not be recorded is asked for again', async () => {
  inboxAnswers({ whatsapp_conversations: dbDown });
  expect((await failedDelivery()).statusCode).toBe(500);
});

// ── send ──

it('an AI reply is stored in the customer thread and marked as an AI reply', async () => {
  h.answer = (table, c) => {
    if (table === 'whatsapp_settings') return { data: { wa_phone_number_id: 'pn', wa_access_token: 't' }, error: null };
    if (c.select && c.eq) return { data: { thread_id: '15125550100_15550001111' }, error: null };
    return undefined;
  };
  web.mockResolvedValue(new Response(JSON.stringify({ messages: [{ id: 'wa-out' }] })));
  const res = await (send as any)({ httpMethod: 'POST', headers: { 'x-internal-secret': 'int' }, body: JSON.stringify({ userId: 'u1', to: '15125550100', body: 'Sure.', qualification: { score: 40 } }) }, {});
  expect(res.statusCode).toBe(200);
  expect(h.writes[0].row).toMatchObject({ direction: 'outbound', thread_id: '15125550100_15550001111', qualification: { score: 40 }, wa_message_id: 'wa-out' });
});

// ── AI responder ──

const reply = (over = {}) => chatCompletion.mockResolvedValue(JSON.stringify({ reply: 'Sure, today at 4.', intent: 'inquiry', score: 40, ...over }));
const message = { id: 'msg-1', from_number: '15125550100', to_number: '15550001111', body: 'latest question', thread_id: 't', ai_draft_status: null };
function conversation(settings: any, rows: any[] = [message], aiReplies = 0) {
  h.answer = (table, c) => {
    if (table === 'whatsapp_settings') return { data: settings, error: null };
    if (c.select?.[1]?.count) return { data: null, count: aiReplies, error: null };
    if (table === 'whatsapp_conversations' && c.limit) {
      const sorted = c.order[1].ascending ? rows : [...rows].reverse();
      return { data: sorted.slice(0, c.limit[0]), error: null };
    }
    if (table === 'whatsapp_conversations' && c.select) return { data: message, error: null };
    return undefined;
  };
}
const respond = () => (responder as any)({ httpMethod: 'POST', headers: { 'x-internal-secret': 'int' }, body: JSON.stringify({ messageId: 'msg-1', userId: 'u1' }) }, {});
const subject = () => (n.alertOwner.mock.calls[0] as any[])[2];

it('auto-reply that goes out sends no owner alert', async () => {
  conversation({ auto_reply_enabled: true });
  reply();
  await respond();
  expect(web).toHaveBeenCalledTimes(1);
  expect(n.alertOwner).not.toHaveBeenCalled();
});

it('in a long conversation the AI still sees the latest message', async () => {
  conversation({ auto_reply_enabled: true }, [...Array.from({ length: 12 }, (_, i) => ({ direction: 'inbound', body: `old ${i}.` })), { direction: 'inbound', body: 'latest question' }]);
  reply();
  await respond();
  const prompt = chatCompletion.mock.calls[0][1] as string;
  expect(prompt).toContain('latest question');
  expect(prompt.indexOf('old 11.')).toBeLessThan(prompt.indexOf('latest question'));
});

it('AI failure: the owner is told', async () => {
  conversation({ auto_reply_enabled: true });
  chatCompletion.mockRejectedValue(new Error('model down'));
  await respond();
  expect(subject()).toContain('was not answered');
});

it.each([
  ['a normal reply', {}],
  // 00:00-00:01 means "closed" at any real time except that one minute.
  ['the closed-hours reply', { business_hours_only: true, business_hours_start: '00:00', business_hours_end: '00:01' }],
])('%s that cannot be sent goes back to pending and the owner is told', async (_, hours) => {
  conversation({ auto_reply_enabled: true, ...hours });
  reply();
  web.mockResolvedValue(new Response('{"error":"token expired"}', { status: 502 }));
  await respond();
  expect(h.writes.at(-1)?.row).toEqual({ ai_draft_status: 'pending' });
  expect(subject()).toContain('was not answered');
});

it('draft mode: the owner is told a reply is waiting, but not for spam', async () => {
  conversation({ auto_reply_enabled: false });
  reply();
  await respond();
  expect(subject()).toContain('waiting for your approval');
  n.alertOwner.mockClear();
  reply({ intent: 'spam' });
  await respond();
  expect(n.alertOwner).not.toHaveBeenCalled();
});

it.each([[4, 1, 0], [5, 0, 1]])('limit of 5: after %i AI replies it sends %i more and alerts the owner %i time(s)', async (sent, sends, alerts) => {
  conversation({ auto_reply_enabled: true, max_ai_messages_per_conversation: 5 }, [message], sent);
  reply();
  await respond();
  expect(web).toHaveBeenCalledTimes(sends);
  expect(n.alertOwner).toHaveBeenCalledTimes(alerts);
});

it('hands its qualification to the sender, so the reply counts toward the limit', async () => {
  conversation({ auto_reply_enabled: true });
  reply();
  await respond();
  expect(JSON.parse(web.mock.calls[0][1].body).qualification).toMatchObject({ intent: 'inquiry', score: 40 });
});
