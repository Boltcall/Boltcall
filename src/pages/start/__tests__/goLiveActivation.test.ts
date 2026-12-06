import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ existing: null as unknown, sub: null as unknown, authedFetch: vi.fn() }));

vi.mock('../../../lib/supabase', () => ({
  supabase: {
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'in', 'order', 'limit', 'abortSignal']) chain[m] = () => chain;
      chain.maybeSingle = async () => ({ data: table === 'phone_numbers' ? mocks.existing : mocks.sub });
      return chain;
    },
  },
}));
vi.mock('../../../lib/authedFetch', () => ({ authedFetch: (...a: unknown[]) => mocks.authedFetch(...a) }));

import { activateNumber, forwardingCodes, prettyNumber } from '../goLiveActivation';

describe('activateNumber', () => {
  beforeEach(() => {
    mocks.existing = null;
    mocks.sub = null;
    mocks.authedFetch.mockReset();
  });

  it('skips the purchase when the workspace already has a number', async () => {
    mocks.existing = { phone_number: '+15125551234' };
    expect(await activateNumber('u1', 'Acme Law')).toEqual({ status: 'ready', number: '+15125551234' });
    expect(mocks.authedFetch).not.toHaveBeenCalled();
  });

  it('never buys for an unpaid user', async () => {
    expect(await activateNumber('u1', 'Acme Law', { pollMs: 1, maxPolls: 2 })).toEqual({ status: 'payment_pending' });
    expect(mocks.authedFetch).not.toHaveBeenCalled();
  });

  it('requests idempotent onboarding activation in the selected country', async () => {
    mocks.sub = { id: 's1' };
    mocks.authedFetch.mockResolvedValue({ ok: true, json: async () => ({ phone_number: '+15125559999' }) });
    expect(await activateNumber('u1', 'Acme Law', { country: 'CA' })).toEqual({ status: 'ready', number: '+15125559999' });
    expect(mocks.authedFetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(mocks.authedFetch.mock.calls[0][1].body)).toMatchObject({ action: 'purchase', onboarding: true, country_code: 'CA' });
  });

  it('reports a purchase failure without throwing', async () => {
    mocks.sub = { id: 's1' };
    mocks.authedFetch.mockResolvedValue({ ok: false, json: async () => ({ error: 'Phone provider unavailable.' }) });
    expect(await activateNumber('u1', 'Acme Law')).toEqual({ status: 'error', message: 'Phone provider unavailable.' });
  });
});

describe('forwarding codes', () => {
  it('builds tap-to-dial codes with an encoded #', () => {
    expect(prettyNumber('+15125551234')).toBe('(512) 555-1234');
    expect(forwardingCodes('+15125551234')).toEqual([
      { carrier: 'Verizon', display: '*715125551234', href: 'tel:*715125551234' },
      { carrier: 'AT&T and T-Mobile', display: '**004*5125551234#', href: 'tel:**004*5125551234%23' },
    ]);
  });
});
