import type { Handler } from '@netlify/functions';
import { createHash } from 'node:crypto';
import { requireAuth } from './_shared/require-auth';
import { withLegacyHandler } from './_shared/runtime-compat';
import { getServiceSupabase } from './_shared/token-utils';

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json',
};
const reply = (statusCode: number, body: object) => ({ statusCode, headers, body: JSON.stringify(body) });

const handler: Handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers, body: '' };
  if (event.httpMethod !== 'POST') return reply(405, { error: 'Method not allowed' });
  const auth = await requireAuth(event);
  if (!auth.ok) return auth.response;

  try {
    const body = JSON.parse(event.body || '{}');
    const source = body.source;
    const contact = typeof body.contact === 'string' ? body.contact.trim() : '';
    const startedAt = Date.parse(body.startedAt);
    if ((source !== 'phone' && source !== 'form') || !contact || contact.length > 254 ||
        !Number.isFinite(startedAt) || startedAt < Date.now() - 15 * 60_000 || startedAt > Date.now() + 60_000) {
      return reply(400, { error: 'Start a new test and enter the contact used in that test.' });
    }

    const sb = getServiceSupabase();
    const since = new Date(startedAt).toISOString();
    const { data: agents, error: agentsError } = await sb.from('agents').select('retell_agent_id')
      .eq('user_id', auth.userId).not('retell_agent_id', 'is', null);
    if (agentsError) throw agentsError;
    if (!agents?.length) return reply(409, { error: 'Finish setting up your Boltcall agent first.' });
    const calls = () => sb.from('retell_calls').select('call_id, retell_agent_id, started_at, duration_s')
      .in('retell_agent_id', agents.map((agent) => agent.retell_agent_id)).gte('started_at', since)
      .in('call_type', ['phone_call', 'outbound_api', 'outbound_phone_call'])
      .eq('retell_payload->>call_status', 'ended').gte('duration_s', 8)
      .order('started_at', { ascending: false }).limit(1);

    let proof;
    if (source === 'phone') {
      if (!/^\+[1-9]\d{6,14}$/.test(contact)) return reply(400, { error: 'Enter the caller number with its country code.' });
      const { data: owned, error: numberError } = await sb.from('phone_numbers').select('phone_number')
        .eq('user_id', auth.userId).eq('status', 'active');
      if (numberError) throw numberError;
      if (!owned?.length) return reply(409, { error: 'Connect an active Boltcall number first.' });
      const { data, error } = await calls().eq('retell_payload->>direction', 'inbound').eq('retell_payload->>from_number', contact)
        .in('retell_payload->>to_number', owned.map((number) => number.phone_number)).maybeSingle();
      if (error) throw error;
      proof = data;
    } else {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact)) return reply(400, { error: 'Enter the email used on your published form.' });
      const { data: lead, error: formError } = await sb.from('leads').select('id').eq('user_id', auth.userId)
        .in('source', ['website_form', 'web_form']).eq('email', contact).gte('created_at', since)
        .order('created_at', { ascending: false }).limit(1).maybeSingle();
      if (formError) throw formError;
      if (!lead) return reply(200, { status: 'waiting', message: 'Boltcall has not received that form submission yet.' });
      const { data, error } = await calls().eq('retell_payload->>direction', 'outbound')
        .eq('retell_payload->metadata->>lead_id', lead.id).maybeSingle();
      if (error) throw error;
      if (!data) return reply(200, { status: 'waiting', message: 'The form reached Boltcall. Answer the callback and check again after it ends.' });
      proof = data;
    }

    if (!proof || !proof.retell_agent_id) {
      return reply(200, { status: 'waiting', message: 'A completed test call has not reached Boltcall yet.' });
    }

    if (body.confirmed !== true) return reply(200, { status: 'received', receivedAt: proof.started_at });

    const digest = createHash('sha256').update(JSON.stringify([auth.userId, source, proof.call_id])).digest('hex');
    const id = `${digest.slice(0, 8)}-${digest.slice(8, 12)}-5${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
    const { error } = await sb.from('agent_test_runs').upsert({
      id,
      user_id: auth.userId,
      agent_id: proof.retell_agent_id,
      test_type: 'live_source',
      status: 'completed',
      trigger_source: source,
      scenarios_total: 1,
      scenarios_passed: 1,
      results: [{ call_id: proof.call_id, received_at: proof.started_at, handoff_confirmed: true }],
    }, { onConflict: 'id', ignoreDuplicates: true });
    if (error) throw error;
    return reply(200, { status: 'verified', receivedAt: proof.started_at });
  } catch (error) {
    console.error('Could not verify onboarding lead source:', error instanceof Error ? error.message : 'request failed');
    return reply(503, { error: 'We could not check your test right now. Try again in a moment.' });
  }
};

export const testHandler = handler;
export default withLegacyHandler(handler);
