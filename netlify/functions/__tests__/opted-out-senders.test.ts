import { beforeEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  optouts: { data: [] as { phone: string }[], error: null as { message: string } | null },
  sendAcsSms: vi.fn(async (..._args: unknown[]) => ({ success: true, messageId: 'm' })),
}));

const OPTED_OUT = '+15125550100';
const TYPED = '(512) 555-0100'; // same person, as an owner or caller would write it

const rows: Record<string, unknown> = {
  agents: { user_id: 'u1', language: 'en-US' },
  sms_conversations: { id: 'm1', from_number: OPTED_OUT, to_number: '+15125550199', ai_draft: 'Still interested?' },
};
function table(name: string) {
  const q: any = {};
  for (const m of ['select', 'eq', 'in', 'not', 'order', 'limit', 'update', 'insert', 'upsert']) q[m] = () => q;
  q.single = q.maybeSingle = async () => ({ data: rows[name] ?? null, error: null });
  q.then = (resolve: any) => resolve(name === 'sms_optouts' ? h.optouts : { data: name === 'phone_numbers' ? [{ phone_number: '+15125550199' }] : [], error: null });
  return q;
}

vi.mock('../_shared/token-utils', () => ({
  getServiceSupabase: () => ({ from: table }), deductTokens: vi.fn(), deductTokensBatch: vi.fn(), TOKEN_COSTS: { sms_sent: 1 },
}));
vi.mock('../_shared/notify', () => ({ alertOwner: vi.fn(async () => true), notifyError: vi.fn(), notifyInfo: vi.fn() }));
vi.mock('../_shared/acs-sdk', () => ({ sendAcsSms: h.sendAcsSms }));
vi.mock('../_shared/user-auth', () => ({
  requireUser: async () => ({ ok: true, userId: 'u1' }), requireInternalOrMatchingUser: async () => ({ ok: true }),
}));
vi.mock('../_shared/validate-api-key', () => ({ authenticateApiKey: async () => ({ hasKey: false }) }));
vi.mock('../_shared/twilio-from-number', async (original) => ({
  ...(await original<object>()), resolveTwilioFromNumber: async () => '+15125550199',
}));

import { testHandler as acs } from '../acs-sms';
import { testHandler as responder } from '../sms-ai-responder';
import { testHandler as tools } from '../agent-tools';

const fetchMock = vi.fn(async (..._args: unknown[]) => new Response('{"sid":"SM1"}', { status: 201 }));
const post = (body: unknown, headers = {}) => ({ httpMethod: 'POST', headers, body: JSON.stringify(body) }) as any;
const approve = () => responder(post({ action: 'approve', messageId: 'm1', userId: 'u1' }), {} as any) as Promise<any>;
const single = () => acs(post({ action: 'send', to: TYPED, message: 'hi' }), {} as any) as Promise<any>;
const bulk = () => acs(post({ action: 'send_bulk', messages: [{ to: TYPED, message: 'a' }, { to: '+15125550177', message: 'b' }] }), {} as any) as Promise<any>;
const toolSms = () => tools(post(
  { name: 'send_sms', call: { call_id: 'c1', agent_id: 'a1' }, args: { phone_number: TYPED, message: 'hi' } },
  { 'x-agent-tools-secret': 'secret' },
), {} as any) as Promise<any>;
const texts = () => h.sendAcsSms.mock.calls.length + fetchMock.mock.calls.filter(([u]) => String(u).includes('Messages.json')).length;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', fetchMock);
  h.optouts = { data: [{ phone: OPTED_OUT }], error: null };
  for (const k of ['ACS_CONNECTION_STRING', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN']) vi.stubEnv(k, 'x');
  vi.stubEnv('AGENT_TOOLS_SHARED_SECRET', 'secret');
});

it('approving an old draft does not text someone who replied STOP', async () => {
  expect((await approve()).statusCode).toBe(409);
  expect(texts()).toBe(0);
});

it('acs-sms does not text someone who replied STOP', async () => {
  expect((await single()).statusCode).toBe(409);
  expect(texts()).toBe(0);
});

it('acs-sms bulk skips only the person who replied STOP', async () => {
  await bulk();
  expect(h.sendAcsSms.mock.calls.map((c) => c[1])).toEqual(['+15125550177']);
});

it('the voice agent does not text someone who replied STOP, and says so', async () => {
  expect((await toolSms()).body).toContain('replied STOP');
  expect(texts()).toBe(0);
});

it('no text goes out when the opt-out list cannot be read', async () => {
  h.optouts = { data: [], error: { message: 'db down' } };
  await approve(); await single(); await bulk(); await toolSms();
  expect(texts()).toBe(0);
});

it('everyone else still gets the text', async () => {
  h.optouts = { data: [], error: null };
  await approve(); await single(); await bulk(); await toolSms();
  expect(texts()).toBe(5);
});
