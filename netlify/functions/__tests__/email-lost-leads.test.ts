import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const n = vi.hoisted(() => ({ alertOwner: vi.fn(async () => true), notifyError: vi.fn() }));
const chatCompletion = vi.hoisted(() => vi.fn());
const h = vi.hoisted(() => ({ writes: [] as any[], answer: (_table: string, _calls: any): any => undefined, dailyCount: 0 }));

// Records writes. `h.answer` decides what a query returns; the default is an empty success.
const db = vi.hoisted(() => ({
  rpc: async () => ({ data: h.dailyCount, error: null }),
  from(table: string) {
    const calls: any = {};
    const q: any = new Proxy({}, {
      get: (_, op: string) => {
        if (op === 'then') return (ok: any, bad: any) => Promise.resolve(h.answer(table, calls) ?? { data: null, error: null }).then(ok, bad);
        return (...args: any[]) => {
          calls[op] = args;
          if (['insert', 'upsert', 'update'].includes(op)) h.writes.push({ table, op, row: args[0] });
          return q;
        };
      },
    });
    return q;
  },
}));

vi.mock('@netlify/functions', () => ({ schedule: (_: string, fn: any) => fn }));
vi.mock('../_shared/token-utils', () => ({ getServiceSupabase: () => db, deductTokens: vi.fn() }));
vi.mock('../_shared/notify', () => n);
vi.mock('../_shared/agency-runner-auth', () => ({ authorizeRunner: async () => ({ ok: true }) }));
vi.mock('../_shared/chats-sync', () => ({ appendChatMessage: vi.fn() }));
vi.mock('../_shared/setup-workspace', () => ({ ensureWorkspaceForUser: async () => null }));
vi.mock('../_shared/azure-ai', () => ({ chatCompletion }));
vi.mock('../_shared/agent-context', () => ({ buildAgentContext: async () => ({}) }));
vi.mock('../_shared/user-auth', () => ({ requireInternalOrMatchingUser: async () => ({ ok: true }) }));

import { testHandler as poller } from '../email-inbox-poller';
import { testHandler as responder } from '../email-ai-responder';

const account = {
  id: 'acc', user_id: 'u1', provider: 'gmail', email_address: 'office@firm.test', access_token: 'a', refresh_token: 'r',
  token_expires_at: '2099-01-01T00:00:00Z', sync_cursor: '100', is_active: true,
  settings: { auto_send: true, response_tone: 'professional', excluded_senders: [], daily_cap: 50 },
};
const json = (body: any, status = 200) => new Response(JSON.stringify(body), { status });
const history = (ids: string[], extra = {}) => json({ historyId: '200', history: ids.map((id) => ({ id: `r-${id}`, messagesAdded: [{ message: { id } }] })), ...extra });
const gmailMessage = (id: string) => json({
  id, threadId: `t-${id}`, snippet: 'I need a lawyer', internalDate: String(Date.now()),
  payload: { headers: [{ name: 'From', value: 'Dana <dana@lead.test>' }, { name: 'To', value: 'office@firm.test' }, { name: 'Subject', value: 'Help' }] },
});

let acc: any;
let web: (url: string) => Response;
let calls: string[];
const saved = () => h.writes.filter((w) => w.table === 'email_messages' && w.op === 'upsert').map((w) => w.row.provider_message_id);
const cursors = () => h.writes.filter((w) => w.table === 'email_accounts' && w.row.sync_cursor).map((w) => w.row.sync_cursor);
const cursor = () => cursors().at(-1);
const poll = () => (poller as any)({ headers: {} }, {});

beforeEach(() => {
  vi.clearAllMocks();
  h.writes = [];
  h.dailyCount = 0;
  acc = structuredClone(account);
  h.answer = (table, c) => {
    if (table === 'email_accounts' && c.select) return { data: [acc], error: null };
    if (table === 'email_threads') return { data: { id: 'thread-1', message_count: 0 }, error: null };
    return undefined;
  };
  calls = [];
  web = (url) => url.includes('/history?') ? history(['m1']) : url.includes('/messages/') ? gmailMessage(url.match(/messages\/(\w+)/)![1]) : json({});
  vi.stubGlobal('fetch', vi.fn(async (url: any) => { calls.push(String(url)); return web(String(url)); }));
  vi.stubEnv('GOOGLE_CLIENT_ID', 'id');
  vi.stubEnv('GOOGLE_CLIENT_SECRET', 'secret');
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it('saves a new email, asks for a reply and moves on', async () => {
  await poll();
  expect(saved()).toEqual(['m1']);
  expect(cursor()).toBe('200');
  expect(calls.some((u) => u.endsWith('/email-ai-responder'))).toBe(true);
});

it('an email Gmail could not return is fetched again next time, and the others are still saved', async () => {
  web = (url) => url.includes('/history?') ? history(['m1', 'm2']) : url.includes('/messages/m1') ? json({}, 503) : url.includes('/messages/') ? gmailMessage('m2') : json({});
  await poll();
  expect(saved()).toEqual(['m2']);
  expect(cursor()).toBeUndefined();
  expect(n.notifyError).toHaveBeenCalled();
});

it('an email the database refused is fetched again next time', async () => {
  const base = h.answer;
  h.answer = (table, c) => table === 'email_messages' && c.upsert ? { data: null, error: { message: 'timeout' } } : base(table, c);
  await poll();
  expect(cursor()).toBeUndefined();
});

it('an email that is already saved is not saved twice on a retry', async () => {
  const base = h.answer;
  h.answer = (table, c) => table === 'email_messages' && c.select ? { data: { thread_id: 'thread-1', ai_draft_status: 'auto_sent' }, error: null } : base(table, c);
  await poll();
  expect(saved()).toEqual([]);
  expect(calls.some((u) => u.endsWith('/email-ai-responder'))).toBe(false);
  expect(cursor()).toBe('200');
});

it('reads every page of a busy inbox before moving the cursor', async () => {
  web = (url) => url.includes('pageToken=p2') ? history(['m2']) : url.includes('/history?') ? history(['m1'], { nextPageToken: 'p2' }) : url.includes('/messages/') ? gmailMessage(url.match(/messages\/(\w+)/)![1]) : json({});
  await poll();
  expect(saved()).toEqual(['m1', 'm2']);
});

const twoPages = (second: () => Response) => (url: string) =>
  url.includes('pageToken=p2') ? history(['m2'], { historyId: '300' })
    : url.includes('/history?') ? history(['m1'], { nextPageToken: 'p2' })
      : url.includes('/messages/m2') ? second()
        : url.includes('/messages/') ? gmailMessage('m1') : json({});

it('saves its place after each page, and ends at the position read with the first page', async () => {
  web = twoPages(() => gmailMessage('m2'));
  await poll();
  expect(cursors()).toEqual(['r-m1', '200']);
});

it('cut off or failing on page 2, the next run starts after page 1', async () => {
  web = twoPages(() => json({}, 503));
  await poll();
  expect(cursors()).toEqual(['r-m1']);
});

it('one email that can never be fetched is reported and does not block the rest', async () => {
  web = (url) => url.includes('/history?') ? history(['m1', 'm2']) : url.includes('/messages/m1') ? json({}, 400) : url.includes('/messages/') ? gmailMessage('m2') : json({});
  await poll();
  expect(saved()).toEqual(['m2']);
  expect(cursor()).toBe('200');
  expect(n.notifyError).toHaveBeenCalledTimes(1);
  expect(n.alertOwner).toHaveBeenCalledTimes(1);
});

it.each([401, 403, 429])('a %i on one email is temporary: it is fetched again', async (status) => {
  web = (url) => url.includes('/history?') ? history(['m1']) : url.includes('/messages/') ? json({}, status) : json({});
  await poll();
  expect(cursor()).toBeUndefined();
});

it('an email the database can never accept is reported and skipped', async () => {
  const base = h.answer;
  h.answer = (table, c) => table === 'email_messages' && c.upsert ? { data: null, error: { code: '22P05', message: 'bad text' } } : base(table, c);
  await poll();
  expect(cursor()).toBe('200');
  expect(n.alertOwner).toHaveBeenCalledTimes(1);
});

it('first sync: the cursor is read before the inbox list, so mail arriving in between is not skipped', async () => {
  acc.sync_cursor = null;
  web = (url) => url.includes('/profile') ? json({ historyId: '150' }) : url.includes('/messages/') ? gmailMessage('m1') : url.includes('/messages?') ? json({ messages: [{ id: 'm1' }] }) : json({});
  await poll();
  expect(cursor()).toBe('150');
  expect(calls.findIndex((u) => u.includes('/profile'))).toBeLessThan(calls.findIndex((u) => u.includes('/messages?')));
});

it('over the daily cap the email is still saved, gets no AI reply, and the owner is told once', async () => {
  h.dailyCount = 50;
  await poll();
  expect(saved()).toEqual(['m1']);
  expect(calls.some((u) => u.endsWith('/email-ai-responder'))).toBe(false);
  expect(n.alertOwner).toHaveBeenCalledTimes(1);
  h.dailyCount = 51;
  await poll();
  expect(n.alertOwner).toHaveBeenCalledTimes(1);
});

it('access revoked: polling stops and the owner is asked to reconnect', async () => {
  acc.token_expires_at = '2020-01-01T00:00:00Z';
  web = () => json({ error: 'invalid_grant' }, 400);
  await poll();
  expect(h.writes).toContainEqual({ table: 'email_accounts', op: 'update', row: expect.objectContaining({ is_active: false }) });
  expect(n.alertOwner).toHaveBeenCalledWith(expect.anything(), 'u1', expect.stringContaining('office@firm.test'), expect.anything(), { urgent: true });
});

it('no refresh token: the owner is asked to reconnect instead of failing every 3 minutes', async () => {
  acc.token_expires_at = '2020-01-01T00:00:00Z';
  acc.refresh_token = null;
  await poll();
  expect(n.alertOwner).toHaveBeenCalledTimes(1);
});

// ── email-ai-responder ──

const inbound = (i: number, status: string | null = null) => ({
  id: `in-${i}`, direction: 'inbound', from_address: 'dana@lead.test', subject: 'Help', body_text: `question ${i}`,
  received_at: `2026-12-0${i}T10:00:00Z`, ai_draft_status: status,
});
/** Orders and limits like Postgres does, so the query itself is under test. */
function thread(messages: any[], autoSend = true) {
  h.answer = (table, c) => {
    if (table === 'email_threads') return { data: { id: 't', subject: 'Help', email_account_id: 'acc', email_accounts: { settings: { auto_send: autoSend } } }, error: null };
    if (table === 'email_accounts') return { data: acc, error: null };
    if (table === 'email_messages' && c.select) {
      const dir = c.order[1].ascending ? 1 : -1;
      return { data: [...messages].sort((a, b) => dir * a.received_at.localeCompare(b.received_at)).slice(0, c.limit[0]), error: null };
    }
    return undefined;
  };
}
const respond = () => (responder as any)({ httpMethod: 'POST', headers: {}, body: JSON.stringify({ threadId: 't', userId: 'u1', accountId: 'acc' }) }, {});

it('the 6th email in a thread gets a reply', async () => {
  thread([...[1, 2, 3, 4, 5].map((i) => inbound(i, 'auto_sent')), inbound(6)]);
  chatCompletion.mockResolvedValue('Hello Dana');
  web = () => json({ id: 'sent-1' });
  const res = await respond();
  expect(JSON.parse(res.body)).toMatchObject({ success: true, messageId: 'in-6' });
  expect(calls.some((u) => u.includes('/messages/send'))).toBe(true);
  expect(n.alertOwner).not.toHaveBeenCalled();
});

it('a reply the provider refused goes back to pending and the owner is told', async () => {
  thread([inbound(1)]);
  chatCompletion.mockResolvedValue('Hello Dana');
  web = () => json({ error: 'forbidden' }, 403);
  await respond();
  expect(h.writes.filter((w) => w.table === 'email_messages').at(-1)?.row).toEqual({ ai_draft_status: 'pending' });
  expect(n.alertOwner).toHaveBeenCalledTimes(1);
});

it.each([[true, 1], [false, 0]])('AI failure with auto-send %s alerts the owner %i time(s)', async (autoSend, times) => {
  thread([inbound(1)], autoSend);
  chatCompletion.mockRejectedValue(new Error('model down'));
  expect((await respond()).statusCode).toBe(500);
  expect(n.alertOwner).toHaveBeenCalledTimes(times);
});
