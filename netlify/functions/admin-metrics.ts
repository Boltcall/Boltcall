import { Handler } from '@netlify/functions';
import type { User } from '@supabase/supabase-js';
import { getServiceSupabase } from './_shared/token-utils';
import { withLegacyHandler } from './_shared/runtime-compat';

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json',
};

const FALLBACK_BATCH = 10;

/**
 * One malformed auth row makes the bulk list fail for everybody. When that
 * happens, read one user per page so only the bad rows are lost, and count them.
 * Throws when a whole batch fails: that is an outage, not a bad row.
 */
export async function loadAuthUsers(admin: ReturnType<typeof getServiceSupabase>['auth']['admin']) {
  const bulk = await admin.listUsers({ perPage: 1000 });
  if (!bulk.error) return { users: bulk.data.users, unreadable: 0 };
  console.warn(`[admin-metrics] bulk user list failed, reading one by one: ${bulk.error.message}`);

  const users: User[] = [];
  let unreadable = 0;
  // ponytail: one request per user, fine for hundreds; repair the bad row before thousands.
  for (let first = 1; ; first += FALLBACK_BATCH) {
    const pages = await Promise.all(
      Array.from({ length: FALLBACK_BATCH }, (_, i) => admin.listUsers({ page: first + i, perPage: 1 })),
    );
    const failed = pages.filter((p) => p.error).length;
    if (failed === FALLBACK_BATCH) throw new Error(`User list unavailable: ${bulk.error.message}`);
    unreadable += failed;
    for (const p of pages) if (!p.error) users.push(...p.data.users);
    if (pages.some((p) => !p.error && p.data.users.length === 0)) break;
  }
  if (unreadable) console.warn(`[admin-metrics] ${unreadable} user(s) could not be read`);
  return { users, unreadable };
}

const handler: Handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers, body: '' };
  if (event.httpMethod !== 'POST') return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };

  const authHeader = event.headers['authorization'] || '';
  const token = authHeader.replace('Bearer ', '').trim();
  if (!token) return { statusCode: 401, headers, body: JSON.stringify({ error: 'Unauthorized' }) };

  const supa = getServiceSupabase();

  // Verify caller's identity from their JWT
  const { data: { user }, error: authErr } = await supa.auth.getUser(token);
  if (authErr || !user?.email) {
    return { statusCode: 401, headers, body: JSON.stringify({ error: 'Invalid token' }) };
  }

  // Confirm they are a platform admin
  const { data: adminRow } = await supa
    .from('platform_admins')
    .select('id')
    .eq('email', user.email)
    .maybeSingle();

  if (!adminRow) {
    return { statusCode: 403, headers, body: JSON.stringify({ error: 'Forbidden — not a platform admin' }) };
  }

  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const todayIso = todayStart.toISOString();

  // Fetch everything in parallel — service role bypasses all RLS
  const [
    authResult,
    { data: workspaces },
    { data: agents },
    { data: leads },
    { data: winsToday },
    { data: healsToday },
    { data: recentWins },
    { data: recentHeals },
    { data: phoneNumbers },
    { data: businessProfiles },
  ] = await Promise.all([
    loadAuthUsers(supa.auth.admin).catch((err: Error) => {
      console.error('[admin-metrics]', err.message);
      return null;
    }),
    supa.from('workspaces').select('id, name, user_id, created_at'),
    supa.from('agents').select('id, user_id, name, created_at'),
    supa.from('leads').select('id, user_id, created_at'),
    supa.from('conversation_wins').select('id, user_id, channel, outcome_type, created_at').gte('created_at', todayIso),
    supa.from('agent_self_heal_log').select('id, user_id, status, fix_pass_count, fix_total_runs, created_at').gte('created_at', todayIso),
    supa.from('conversation_wins').select('id, user_id, channel, outcome_type, summary, created_at').order('created_at', { ascending: false }).limit(20),
    supa.from('agent_self_heal_log').select('id, user_id, status, fix_pass_count, fix_total_runs, created_at').order('created_at', { ascending: false }).limit(20),
    supa.from('phone_numbers').select('id, user_id, phone_number'),
    supa.from('business_profiles').select('id, user_id, business_name, industry'),
  ]);

  if (!authResult) {
    return { statusCode: 502, headers, body: JSON.stringify({ error: 'Could not load users' }) };
  }
  const { users: authUsers, unreadable: unreadableUsers } = authResult;

  // Build per-user aggregation maps
  const agentsByUser: Record<string, number> = {};
  (agents || []).forEach(a => { agentsByUser[a.user_id] = (agentsByUser[a.user_id] || 0) + 1; });

  const leadsByUser: Record<string, number> = {};
  (leads || []).forEach(l => { leadsByUser[l.user_id] = (leadsByUser[l.user_id] || 0) + 1; });

  const winsByUser: Record<string, number> = {};
  (winsToday || []).forEach(w => { winsByUser[w.user_id] = (winsByUser[w.user_id] || 0) + 1; });

  const healsByUser: Record<string, number> = {};
  (healsToday || []).forEach(h => { healsByUser[h.user_id] = (healsByUser[h.user_id] || 0) + 1; });

  const phonesByUser: Record<string, number> = {};
  (phoneNumbers || []).forEach(p => { phonesByUser[p.user_id] = (phonesByUser[p.user_id] || 0) + 1; });

  const workspaceByUser: Record<string, string> = {};
  (workspaces || []).forEach(w => { if (w.user_id) workspaceByUser[w.user_id] = w.name; });

  const businessByUser: Record<string, { name: string; industry: string }> = {};
  (businessProfiles || []).forEach(b => {
    if (b.user_id) businessByUser[b.user_id] = { name: b.business_name, industry: b.industry };
  });

  // Build enriched user rows from real auth users
  const userRows = authUsers.map(u => ({
    user_id: u.id,
    email: u.email || 'unknown',
    workspace: workspaceByUser[u.id] || '—',
    business_name: businessByUser[u.id]?.name || '—',
    industry: businessByUser[u.id]?.industry || '—',
    agents: agentsByUser[u.id] || 0,
    leads: leadsByUser[u.id] || 0,
    wins_today: winsByUser[u.id] || 0,
    heals_today: healsByUser[u.id] || 0,
    phones: phonesByUser[u.id] || 0,
    joined: u.created_at,
    last_sign_in: u.last_sign_in_at || null,
  }));

  // Channel breakdown for today's wins
  const winsByChannel: Record<string, number> = {};
  (winsToday || []).forEach(w => {
    winsByChannel[w.channel] = (winsByChannel[w.channel] || 0) + 1;
  });

  return {
    statusCode: 200,
    headers,
    body: JSON.stringify({
      kpis: {
        total_users: authUsers.length + unreadableUsers,
        unreadable_users: unreadableUsers,
        total_agents: (agents || []).length,
        total_leads: (leads || []).length,
        total_phones: (phoneNumbers || []).length,
        wins_today: (winsToday || []).length,
        heals_today: (healsToday || []).length,
        wins_by_channel: winsByChannel,
      },
      users: userRows,
      recent_wins: recentWins || [],
      recent_heals: recentHeals || [],
    }),
  };
};

export const testHandler = handler;
export default withLegacyHandler(handler, { strictCors: true });
