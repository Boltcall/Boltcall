import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  writes: [] as string[],
  answer: (_table: string, _calls: string[]): { data: unknown; error: unknown } => ({ data: null, error: null }),
  notifyError: vi.fn(async (..._args: unknown[]) => undefined),
  getToken: vi.fn(async () => 'paypal-token'),
}));

// Fake Supabase: every chained call is recorded, h.answer decides the result.
function chain(table: string, calls: string[] = []): any {
  return new Proxy({}, {
    get(_target, prop: string) {
      if (prop === 'then') {
        return (resolve: (value: unknown) => void) => {
          const write = calls.find((c) => ['insert', 'update', 'upsert', 'delete'].includes(c));
          if (write) h.writes.push(`${table}.${write}`);
          resolve(h.answer(table, calls));
        };
      }
      return () => chain(table, [...calls, prop]);
    },
  });
}

vi.mock('../_shared/oauth-state', () => ({ verifyOAuthState: () => ({ userId: 'user-1' }) }));
vi.mock('../_shared/token-utils', () => ({ getServiceSupabase: () => ({ from: (t: string) => chain(t) }) }));
vi.mock('../_shared/notify', () => ({ notifyError: h.notifyError }));
vi.mock('../_shared/paypal-client', () => ({
  PAYPAL_API_BASE: 'https://paypal.test',
  PAYPAL_WEBHOOK_ID: 'WH-1',
  PAYPAL_TIERS: [],
  PAYPAL_INTERVALS: [],
  getPayPalAccessToken: h.getToken,
  paypalFetch: vi.fn(),
  paypalPlanId: vi.fn(),
}));

const DB_DOWN = { data: null, error: { message: 'db down' } };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const callback = { httpMethod: 'GET', headers: {}, queryStringParameters: { code: 'c', state: 's' } } as any;

beforeEach(() => {
  vi.clearAllMocks();
  h.writes = [];
  h.answer = () => ({ data: null, error: null });
  h.getToken.mockResolvedValue('paypal-token');
  for (const key of ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'MICROSOFT_CLIENT_ID', 'MICROSOFT_CLIENT_SECRET', 'FB_APP_ID', 'FB_APP_SECRET']) {
    vi.stubEnv(key, 'x');
  }
});

describe.each([
  ['gmail', () => import('../gmail-auth-callback'), 'connect'],
  ['outlook', () => import('../outlook-auth-callback'), 'connect'],
  ['google-calendar', () => import('../google-calendar-auth-callback'), 'gcal'],
] as const)('%s connection', (_name, load, param) => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => reply({
      access_token: 'a', refresh_token: 'r', expires_in: 3600,
      email: 'firm@example.com', emailAddress: 'firm@example.com', mail: 'firm@example.com', historyId: '1', items: [],
    })));
  });
  const run = async () => (await (await load()).testHandler(callback, {} as any) as any).headers.Location as string;

  it('says connected when the connection was saved', async () => {
    expect(await run()).toContain(`${param}=success`);
  });

  it.each(['insert', 'update'])('does not say connected when the %s fails', async (op) => {
    h.answer = (_t, calls) => {
      if (calls.includes(op)) return DB_DOWN;
      return { data: op === 'update' ? { id: 'row-1' } : null, error: null };
    };
    expect(await run()).toContain(`${param}=error`);
    expect(h.writes).toHaveLength(1);
  });

  it('does not insert a second row when the lookup fails', async () => {
    h.answer = (_t, calls) => (calls.includes('select') ? DB_DOWN : { data: null, error: null });
    expect(await run()).toContain(`${param}=error`);
    expect(h.writes).toEqual([]);
  });
});

describe('facebook connection', () => {
  const pages = (subscribe: (id: string) => Response) => vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
    const url = String(input);
    const id = url.match(/\/(page-\d)\/subscribed_apps/)?.[1];
    if (id) return subscribe(id);
    if (url.includes('/me/accounts')) {
      return reply({ data: ['page-1', 'page-2'].map((p) => ({ id: p, name: p, access_token: 't' })) });
    }
    return reply({ access_token: 'user-token' });
  }));
  const run = async () => (await (await import('../facebook-auth-callback')).testHandler(callback, {} as any) as any).headers.Location as string;
  const secondFails = (id: string) => (id === 'page-2' ? reply({ error: { message: 'no permission' } }, 403) : reply({ success: true }));

  it('does not leave a Page that Facebook refused to subscribe looking connected', async () => {
    pages(secondFails);
    expect(await run()).toContain('fb=success&pages=page-1');
    expect(h.writes.filter((w) => w.endsWith('.delete'))).toEqual(['facebook_page_connections.delete']);
    expect(h.notifyError).toHaveBeenCalledTimes(1);
  });

  it('keeps an earlier connection when re-subscribing fails', async () => {
    h.answer = (table, calls) => ({
      data: table === 'facebook_page_connections' && calls.includes('select') ? { user_id: 'user-1' } : null, error: null,
    });
    pages(secondFails);
    await run();
    expect(h.writes).not.toContain('facebook_page_connections.delete');
    expect(h.notifyError).toHaveBeenCalledTimes(1);
  });

  it('does not take a Page over when its current owner cannot be checked', async () => {
    h.answer = (table, calls) => (table === 'facebook_page_connections' && calls.includes('select') ? DB_DOWN : { data: null, error: null });
    pages(() => reply({ success: true }));
    expect(await run()).toContain('fb=store_fail');
    expect(h.writes).toEqual([]);
  });
});

describe('paypal activation event that cannot be verified', () => {
  const post = async () => (await import('../paypal-webhook')).testHandler({
    httpMethod: 'POST', headers: {}, body: JSON.stringify({ event_type: 'BILLING.SUBSCRIPTION.ACTIVATED', resource: { id: 'I-1' } }),
  } as any, {} as any) as Promise<any>;

  it('tells the founder when PayPal says the signature does not match', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply({ verification_status: 'FAILURE' })));
    expect((await post()).statusCode).toBe(401);
    expect(h.notifyError).toHaveBeenCalledTimes(1);
  });

  it('asks PayPal to retry and tells the founder when the check itself fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply({ error: 'down' }, 503)));
    expect((await post()).statusCode).toBe(500);
    expect(h.notifyError).toHaveBeenCalledTimes(1);
  });

  it('does the same when the PayPal credentials are refused', async () => {
    h.getToken.mockRejectedValue(new Error('PayPal auth failed: 401'));
    expect((await post()).statusCode).toBe(500);
    expect(h.notifyError).toHaveBeenCalledTimes(1);
  });

  it('alerts at most once an hour, because anyone can post here', async () => {
    h.answer = (table) => ({
      data: table === 'public_rate_limits' ? { id: 'r', attempts: 1, window_start: new Date().toISOString() } : null, error: null,
    });
    vi.stubGlobal('fetch', vi.fn(async () => reply({ verification_status: 'FAILURE' })));
    expect((await post()).statusCode).toBe(401);
    expect(h.notifyError).not.toHaveBeenCalled();
  });
});
