import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getUserById = vi.hoisted(() => vi.fn());
const listUsers = vi.hoisted(() => vi.fn());

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: { admin: { getUserById, listUsers } },
    from: (table: string) => ({
      select: () => ({
        gte: async () => ({
          data: [
            { user_id: 'broken', status: 'pending' },
            { user_id: 'good', status: 'completed' },
          ],
          error: null,
        }),
        in: async () => ({ data: table === 'business_profiles' ? [{ user_id: 'good', business_name: 'Good Co' }] : [] }),
      }),
    }),
  }),
}));

import { getUserSummaries } from '../daily-lead-summary';
import { findUserByEmail } from '../paypal-webhook';

beforeEach(() => vi.stubEnv('SUPABASE_SERVICE_KEY', 'test-key'));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const stubUsers = (status: number, body: unknown) =>
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })));

describe('one malformed auth user', () => {
  it('does not stop the daily summary for everyone else, and is logged', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    getUserById.mockImplementation(async (id: string) =>
      id === 'broken'
        ? { data: { user: null }, error: { message: 'Database error loading user' } }
        : { data: { user: { id, email: 'owner@good.co' } }, error: null },
    );

    const summaries = await getUserSummaries();

    expect(summaries).toEqual([expect.objectContaining({ userId: 'good', businessName: 'Good Co', completed: 1 })]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('broken'));
    expect(listUsers).not.toHaveBeenCalled();
  });

  it('PayPal lookup matches the exact address only', async () => {
    stubUsers(200, { users: [{ id: '1', email: 'xa@b.co' }, { id: '2', email: 'a@b.co' }] });
    expect(await findUserByEmail('A@b.co')).toEqual({ id: '2', email: 'a@b.co' });
    stubUsers(200, { users: [] });
    expect(await findUserByEmail('a@b.co')).toBeNull();
  });

  it('PayPal lookup throws when it cannot check, so the event is retried', async () => {
    stubUsers(500, { msg: 'Database error finding users' });
    await expect(findUserByEmail('a@b.co')).rejects.toThrow(/lookup by email failed/);
  });

  it('PayPal lookup uses the default project URL when no URL variable is set', async () => {
    vi.stubEnv('SUPABASE_URL', '');
    vi.stubEnv('VITE_SUPABASE_URL', '');
    stubUsers(200, { users: [{ id: '2', email: 'a@b.co' }] });
    expect(await findUserByEmail('a@b.co')).toEqual({ id: '2', email: 'a@b.co' });
    expect(fetch).toHaveBeenCalledWith(
      expect.stringMatching(/^https:\/\/[a-z]+\.supabase\.co\/auth\/v1\/admin\/users\?/),
      expect.anything(),
    );
  });

  it('PayPal lookup names the missing service key instead of calling without one', async () => {
    vi.stubEnv('SUPABASE_SERVICE_KEY', '');
    stubUsers(200, { users: [] });
    await expect(findUserByEmail('a@b.co')).rejects.toThrow(/SUPABASE_SERVICE_KEY is required/);
    expect(fetch).not.toHaveBeenCalled();
  });
});
