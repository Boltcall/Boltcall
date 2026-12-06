import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  owned: 0,
  sub: null as unknown,
  leaseAvailable: true,
  existing: null as { phone_number: string } | null,
  providerList: vi.fn(),
  inserted: vi.fn(),
}));
vi.mock('retell-sdk', () => ({ default: class {
  phoneNumber = { list: state.providerList };
} }));

vi.mock('../_shared/require-auth', () => ({
  requireAuth: vi.fn(async () => ({ ok: true, userId: 'user-a', source: 'jwt' })),
  getUserPhoneNumbers: vi.fn(),
  userOwnsPhoneNumber: vi.fn(),
}));

function chain(table: string) {
  const rows: Record<string, unknown> = {
    business_profiles: { id: 'bp-1' },
    workspaces: { id: 'ws-1', name: 'Harper Law' },
    agents: { retell_agent_id: 'agent-1' },
    subscriptions: state.sub,
    phone_numbers: state.existing,
    provisioning_locks: { locked_at: '2026-12-06T00:00:00Z' },
  };
  const c: any = {};
  for (const k of ['select', 'eq', 'in', 'not', 'order', 'limit', 'delete']) c[k] = vi.fn(() => c);
  c.maybeSingle = vi.fn(async () => ({ data: rows[table] ?? null, error: null }));
  c.insert = vi.fn((row) => { state.inserted(row); return c; });
  c.single = vi.fn(async () => ({ data: table === 'phone_numbers' ? { id: 'number-1' } : rows[table], error: null }));
  c.then = (res: any, rej: any) => Promise.resolve({ count: state.owned, error: null }).then(res, rej);
  return c;
}

vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => ({ from: (t: string) => chain(t), rpc: async () => ({ data: state.leaseAvailable }) })),
}));

const purchase = (onboarding = false) => ({
  httpMethod: 'POST',
  headers: { authorization: 'Bearer t' },
  body: JSON.stringify({ action: 'purchase', country_code: 'US', ...(onboarding ? { onboarding } : {}) }),
} as any);

describe('twilio-numbers purchase cap', () => {
  beforeEach(() => {
    vi.resetModules();
    state.existing = null;
    state.leaseAvailable = true;
    state.providerList.mockReset();
    state.inserted.mockClear();
    process.env.TWILIO_ACCOUNT_SID = 'AC1';
    process.env.TWILIO_AUTH_TOKEN = 't';
    process.env.RETELL_API_KEY = 'k';
    globalThis.fetch = vi.fn(async () => ({ ok: false, json: async () => ({}) })) as any;
  });

  it('refuses a second number without an active subscription, before calling Retell', async () => {
    state.owned = 1;
    state.sub = null;
    const { testHandler } = await import('../twilio-numbers');
    const res = await testHandler(purchase(), {} as any);

    expect(res.statusCode).toBe(402);
    expect(JSON.parse(res.body).code).toBe('subscription_required');
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('lets a first manually requested number through to Retell', async () => {
    state.owned = 0;
    state.sub = null;
    const { testHandler } = await import('../twilio-numbers');
    await testHandler(purchase(), {} as any);

    expect(globalThis.fetch).toHaveBeenCalledWith('https://api.retellai.com/create-phone-number', expect.anything());
  });

  it('returns the existing onboarding number while holding the purchase lease', async () => {
    state.existing = { phone_number: '+12025550101' };
    const { testHandler } = await import('../twilio-numbers');
    const result = await testHandler(purchase(true), {} as any);
    expect(JSON.parse(result.body).phone_number).toBe('+12025550101');
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(state.providerList).not.toHaveBeenCalled();
  });

  it('prevents a second provider purchase while activation is in flight', async () => {
    state.leaseAvailable = false;
    const { testHandler } = await import('../twilio-numbers');
    const result = await testHandler(purchase(true), {} as any);
    expect(result.statusCode).toBe(409);
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(state.providerList).not.toHaveBeenCalled();
  });

  it('reconciles a reserved provider number after a local write failure', async () => {
    state.sub = { id: 'paid' };
    state.providerList.mockResolvedValueOnce({ items: [], has_more: true, pagination_key: 'page-2' });
    state.providerList.mockResolvedValueOnce({ items: [{ nickname: 'Boltcall setup ws-1', phone_number: '+12025550101', inbound_agents: [{ agent_id: 'agent-1' }] }] });
    const { testHandler } = await import('../twilio-numbers');
    const result = await testHandler(purchase(true), {} as any);
    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body).phone_number).toBe('+12025550101');
    expect(state.inserted).toHaveBeenCalledWith(expect.objectContaining({ phone_number: '+12025550101', user_id: 'user-a' }));
    expect(state.providerList).toHaveBeenNthCalledWith(2, { pagination_key: 'page-2' }, expect.anything());
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});
