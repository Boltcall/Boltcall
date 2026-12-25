import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ db: null as any }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => h.db }));
vi.mock('../_shared/notify', () => ({ notifyError: vi.fn(), alertOwner: vi.fn(async () => true) }));
vi.mock('../_shared/verify-signatures', () => ({ verifyTwilioSignature: () => 'valid' }));
import { testHandler as acs } from '../acs-inbound-sms';
import { testHandler as twilio } from '../twilio-inbound-sms';

let writes: Array<{ table: string; op: string; row?: any }>;
/** Records writes. `lookup` is what the phone_numbers query returns. */
function fakeDb(lookup: { data: any; error: any }) {
  return {
    from(table: string) {
      const result = () => table === 'phone_numbers' ? lookup : { data: { id: 'x1' }, error: null };
      const q: any = new Proxy({}, {
        get: (_, op: string) => {
          if (op === 'then') return (ok: any, bad: any) => Promise.resolve(result()).then(ok, bad);
          return (row: any) => { if (['insert', 'upsert', 'update', 'delete'].includes(op)) writes.push({ table, op, row }); return q; };
        },
      });
      return q;
    },
  };
}
const owner = { data: { user_id: 'u1', workspace_id: null }, error: null };
const dbDown = { data: null, error: { code: '57014', message: 'timeout' } };
const optedOut = () => writes.some((w) => w.table === 'sms_optouts' && w.op === 'upsert' && w.row.phone === '+15125550100');

const viaAcs = (message: string) => (acs as any)({
  httpMethod: 'POST', headers: { 'x-acs-webhook-secret': 's' },
  body: JSON.stringify([{ eventType: 'Microsoft.Communication.SMSReceived', data: { from: '+15125550100', to: '+15550001111', message, messageId: 'a1' } }]),
}, {});
const viaTwilio = (Body: string) => (twilio as any)({
  httpMethod: 'POST', headers: { 'x-twilio-signature': 's' },
  body: new URLSearchParams({ From: '+15125550100', To: '+15550001111', Body, MessageSid: 't1' }).toString(),
}, {});

let web: ReturnType<typeof vi.fn>;
beforeEach(() => {
  writes = [];
  for (const [k, v] of Object.entries({ ACS_EVENTGRID_SECRET: 's', URL: 'https://x.test', SUPABASE_SERVICE_KEY: 'k', TWILIO_AUTH_TOKEN: 't' })) vi.stubEnv(k, v);
  web = vi.fn(async () => new Response('{}'));
  vi.stubGlobal('fetch', web);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('a STOP text', () => {
  it('on the Azure line is recorded, gets no AI reply and cancels no appointment', async () => {
    h.db = fakeDb(owner);
    await viaAcs('Stop');
    expect(optedOut()).toBe(true);
    expect(web).not.toHaveBeenCalled();
    expect(writes.some((w) => w.table === 'appointments')).toBe(false);
  });

  it('on the Azure line can be undone with START', async () => {
    h.db = fakeDb(owner);
    await viaAcs('START');
    expect(writes).toContainEqual(expect.objectContaining({ table: 'sms_optouts', op: 'delete' }));
    expect(web).not.toHaveBeenCalled();
  });

  it.each([['Azure', viaAcs], ['Twilio', viaTwilio]])('on the %s line is recorded even when the number lookup fails', async (_, send) => {
    h.db = fakeDb(dbDown);
    await send('STOP');
    expect(optedOut()).toBe(true);
  });

  it('an ordinary Azure text still gets an AI reply', async () => {
    h.db = fakeDb(owner);
    await viaAcs('Can you come today?');
    expect(web).toHaveBeenCalledTimes(1);
    expect(optedOut()).toBe(false);
  });
});
