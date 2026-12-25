import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ db: null as any, notify: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => h.db }));
vi.mock('../_shared/notify', () => ({ notifyError: h.notify }));
vi.mock('../_shared/token-utils', () => ({ deductTokens: vi.fn(), TOKEN_COSTS: { sms_sent: 1, email_sent: 1, outbound_call: 1 } }));
vi.mock('../_shared/twilio-from-number', async (original) => ({
  ...(await original<typeof import('../_shared/twilio-from-number')>()),
  resolveTwilioFromNumber: async () => '+15550001111',
}));
import { testHandler } from '../message-dispatcher';

/** One scheduled message, plus an opt-out table. Filters on updates are honoured. */
function fakeDb(msg: any, optouts: { data: { phone: string }[] | null; error?: any }, failSentUpdates = 0) {
  return {
    from(table: string) {
      const filters: Array<[string, unknown]> = [];
      let patch: any = null;
      let phones: string[] = [];
      const run = () => {
        if (table === 'sms_optouts') return { data: optouts.data?.filter((o) => phones.includes(o.phone)) ?? null, error: optouts.error ?? null };
        if (table !== 'scheduled_messages') return { data: [], error: null };
        if (!patch) return { data: [{ ...msg }], error: null };
        if (patch.status === 'sent' && failSentUpdates-- > 0) return { data: null, error: { message: 'db down' } };
        if (!filters.every(([k, v]) => msg[k] === v)) return { data: [], error: null };
        Object.assign(msg, patch);
        return { data: [{ id: msg.id }], error: null };
      };
      const q: any = {
        select: () => q, lte: () => q, order: () => q, limit: () => q,
        eq: (k: string, v: unknown) => { filters.push([k, v]); return q; },
        in: (_: string, v: string[]) => { phones = v; return q; },
        update: (p: any) => { patch = p; return q; },
        then: (ok: any, bad: any) => Promise.resolve(run()).then(ok, bad),
      };
      return q;
    },
  };
}

const text = (phone: string) => ({ id: 'm1', user_id: 'u1', channel: 'sms', status: 'scheduled', type: 'reminder',
  recipient_phone: phone, message_body: 'See you tomorrow', scheduled_for: '2026-07-11T15:00:00+00:00' });
const run = () => (testHandler as any)({ httpMethod: 'POST', headers: { 'x-dispatcher-key': 'k' } }, {});
let sms: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-07-11T16:00:00Z') }); // noon Eastern
  for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'SUPABASE_SERVICE_KEY']) vi.stubEnv(k, 'x');
  vi.stubEnv('DISPATCHER_SECRET', 'k');
  sms = vi.fn(async () => new Response(JSON.stringify({ sid: 'SM1' }), { status: 201 }));
  vi.stubGlobal('fetch', sms);
  h.notify.mockReset();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('message-dispatcher sending', () => {
  it('sends a due text once', async () => {
    const msg = text('+15125550100');
    h.db = fakeDb(msg, { data: [] });
    await run();
    expect(sms).toHaveBeenCalledTimes(1);
    expect(msg.status).toBe('sent');
  });

  it('never texts someone who replied STOP, however the number was typed', async () => {
    const msg = text('(512) 555-0100');
    h.db = fakeDb(msg, { data: [{ phone: '+15125550100' }] });
    await run();
    expect(sms).not.toHaveBeenCalled();
    expect(msg.status).toBe('cancelled');
  });

  it('holds texts and raises an alert when the opt-out list cannot be read', async () => {
    const msg = text('+15125550100');
    h.db = fakeDb(msg, { data: null, error: { message: 'timeout' } });
    await run();
    expect(sms).not.toHaveBeenCalled();
    expect(msg.status).toBe('scheduled');
    expect(h.notify).toHaveBeenCalled();
  });

  it('two overlapping runs send a message once', async () => {
    h.db = fakeDb(text('+15125550100'), { data: [] });
    await Promise.all([run(), run()]);
    expect(sms).toHaveBeenCalledTimes(1);
  });

  it('retries recording a sent message, and alerts if that keeps failing', async () => {
    const msg = text('+15125550100');
    h.db = fakeDb(msg, { data: [] }, 1);
    await run();
    expect(msg.status).toBe('sent');
    h.db = fakeDb(text('+15125550100'), { data: [] }, 2);
    await run();
    expect(h.notify).toHaveBeenCalledWith(expect.stringContaining('could not be marked sent'), expect.anything(), expect.anything());
  });
});
