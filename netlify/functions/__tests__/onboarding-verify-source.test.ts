import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HandlerContext, HandlerEvent } from '@netlify/functions';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  matches: vi.fn(),
  numberLookup: vi.fn(),
  save: vi.fn(),
}));
vi.mock('../_shared/require-auth', () => ({ requireAuth: mocks.auth }));
vi.mock('../_shared/token-utils', () => ({
  getServiceSupabase: () => ({
    from(table: string) {
      if (table === 'agent_test_runs') return { upsert: mocks.save };
      const filters: Array<[string, string, unknown]> = [];
      const query = {
        select: () => query,
        eq: (field: string, value: unknown) => { filters.push(['eq', field, value]); return query; },
        in: (field: string, value: unknown) => { filters.push(['in', field, value]); return query; },
        gte: (field: string, value: unknown) => { filters.push(['gte', field, value]); return query; },
        not: () => query,
        order: () => query,
        limit: () => query,
        maybeSingle: () => mocks.matches(filters),
        then: (resolve: (value: unknown) => void) => Promise.resolve(table === 'agents' ? { data: [{ retell_agent_id: 'inbound' }] } : mocks.numberLookup(filters)).then(resolve),
      };
      return query;
    },
  }),
}));

import { testHandler } from '../onboarding-verify-source';

const event = (overrides: object = {}) => ({
  httpMethod: 'POST',
  body: JSON.stringify({ source: 'phone', contact: '+12025550101', startedAt: new Date(Date.now() - 5000).toISOString(), ...overrides }),
} as HandlerEvent);
const call = { call_id: 'proof', retell_agent_id: 'inbound', duration_s: 15, started_at: new Date().toISOString() };

describe('lead source verification', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.auth.mockResolvedValue({ ok: true, userId: 'u-1', source: 'jwt' });
    mocks.numberLookup.mockReturnValue({ data: [{ phone_number: '+12025550102' }] });
    mocks.save.mockResolvedValue({ error: null });
  });

  it('scopes the call match to the account, caller, and active Boltcall number', async () => {
    mocks.matches.mockResolvedValue({ data: null });
    const res = await testHandler(event({ confirmed: true }), {} as HandlerContext);
    expect(JSON.parse(res?.body ?? '{}').status).toBe('waiting');
    expect(mocks.matches).toHaveBeenCalledWith(expect.arrayContaining([
      ['in', 'retell_agent_id', ['inbound']],
      ['eq', 'retell_payload->>from_number', '+12025550101'],
      ['eq', 'retell_payload->>direction', 'inbound'],
      ['in', 'retell_payload->>to_number', ['+12025550102']],
    ]));
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('records a completed phone test only after the intended recipient confirms', async () => {
    mocks.matches.mockResolvedValue({ data: call });
    const pending = await testHandler(event(), {} as HandlerContext);
    expect(JSON.parse(pending?.body ?? '{}').status).toBe('received');
    expect(mocks.save).not.toHaveBeenCalled();

    const ready = await testHandler(event({ confirmed: true }), {} as HandlerContext);
    expect(JSON.parse(ready?.body ?? '{}').status).toBe('verified');
    expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({
      user_id: 'u-1', agent_id: 'inbound', test_type: 'live_source', trigger_source: 'phone',
    }), { onConflict: 'id', ignoreDuplicates: true });
  });

  it('requires a form callback tied to that exact submission', async () => {
    mocks.matches.mockResolvedValueOnce({ data: { id: 'submitted-lead' } }).mockResolvedValueOnce({ data: null });
    const res = await testHandler(event({ source: 'form', contact: 'test@example.org', confirmed: true }), {} as HandlerContext);
    expect(JSON.parse(res?.body ?? '{}').status).toBe('waiting');
    expect(mocks.matches).toHaveBeenNthCalledWith(2, expect.arrayContaining([
      ['eq', 'retell_payload->>direction', 'outbound'],
      ['eq', 'retell_payload->metadata->>lead_id', 'submitted-lead'],
    ]));
    expect(mocks.save).not.toHaveBeenCalled();
  });
});
