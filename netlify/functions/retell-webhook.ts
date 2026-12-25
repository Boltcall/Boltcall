import { Handler } from '@netlify/functions';
import { createHash } from 'node:crypto';
import { maskPhone } from './_shared/redact-secrets';
import { alertOwner, notifyError } from './_shared/notify';
import { getServiceSupabase } from './_shared/token-utils';
import { fireWebhooks } from './_shared/fire-webhooks';
import { verifyRetellSignature } from './_shared/verify-signatures';
import { withLegacyHandler } from './_shared/runtime-compat';
import { buildAgentOwnerOrFilter, sanitizeRetellAgentId } from './_shared/lookup-agent-owner';
import { assessLeadValue, formatUsd, smsOwner } from './_shared/lead-value';

/**
 * Retell Post-Call Webhook
 *
 * Receives Retell's post-call webhook events after every call ends.
 *
 * Two pipelines:
 *   A) Missed-call text-back — SMS follow-up for unanswered calls
 *   B) Outcome evaluation — routes all completed calls through conversation-outcome.ts
 *      which records wins in `conversation_wins` or triggers self-heal for failures
 */

const MISSED_CALL_THRESHOLD_MS = 15000;

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json',
};

function isMissedCall(call: any): boolean {
  if (call.call_status === 'not_connected') return true;
  if (call.call_status === 'error') return true;
  if (
    call.call_status === 'ended' &&
    typeof call.duration_ms === 'number' &&
    call.duration_ms < MISSED_CALL_THRESHOLD_MS
  ) {
    return true;
  }
  return false;
}

function substituteTemplate(
  template: string,
  vars: Record<string, string>
): string {
  let result = template;
  for (const [key, value] of Object.entries(vars)) {
    result = result.replace(new RegExp(`\\{\\{${key}\\}\\}`, 'g'), value);
  }
  return result;
}

function substituteFollowupTemplate(template: string, contactName: string | null): string {
  return substituteTemplate(template, {
    client_name: contactName || 'there',
    name: contactName || 'there',
  });
}

// ─── Outcome Evaluation ──────────────────────────────────────────────────────

function buildTranscriptText(call: any): string {
  const transcript = call.transcript_object || call.transcript;
  if (!transcript) return call.call_analysis?.call_summary || '';

  if (Array.isArray(transcript)) {
    return transcript
      .map((t: any) => `${t.role || 'unknown'}: ${t.content || t.words?.map((w: any) => w.word).join(' ') || ''}`)
      .join('\n');
  }

  if (typeof transcript === 'string') return transcript;
  return JSON.stringify(transcript);
}

function internalHeaders(): Record<string, string> {
  const secret = process.env.INTERNAL_API_SECRET || process.env.INTERNAL_WEBHOOK_SECRET;
  return secret ? { 'x-internal-secret': secret } : {};
}

async function triggerOutcomeEvaluation(call: any, agentId: string, userId: string | null): Promise<void> {
  // Only evaluate calls with enough substance
  if (call.call_status !== 'ended') return;
  if ((call.duration_ms || 0) < 15000) return;

  const transcript = buildTranscriptText(call);
  if (!transcript || transcript.length < 50) return;

  const baseUrl = process.env.URL || process.env.DEPLOY_URL || 'https://boltcall.org';

  // conversation-outcome handles win recording OR self-heal trigger
  await dispatchInternal(`${baseUrl}/.netlify/functions/conversation-outcome`, {
    channel: 'voice',
    agentId,
    userId: userId || '',
    conversationId: call.call_id,
    transcript,
    callAnalysis: call.call_analysis || null,
  }, 'outcome-eval', call.call_id, userId || undefined);
}

// An unawaited fetch can be frozen with the Lambda once the webhook returns.
// Await it, but only long enough to be sure the target function was invoked:
// on timeout we stop waiting and the target keeps running on its own
// invocation. Keeps the webhook well inside Retell's response window.
const DISPATCH_TIMEOUT_MS = 3000;
async function dispatchInternal(url: string, body: unknown, label: string, callId: string, userId?: string): Promise<void> {
  try {
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...internalHeaders() },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(DISPATCH_TIMEOUT_MS),
    });
  } catch (err) {
    if ((err as Error)?.name === 'TimeoutError') return; // dispatched, still running
    console.error(`[retell-webhook] ${label} trigger failed (non-blocking):`, err);
    await notifyError(`retell-webhook: ${label}`, err, { callId, userId });
  }
}

// ─── Post-call intake + urgent alert ─────────────────────────────────────────
// custom_analysis_data comes from the agent's post_call_analysis_data
// (retell-agents getDefaultAgentConfig). Stored on this call's lead; an urgent
// matter or a big job (lead-value.ts) alerts the owner once per call.

async function applyCallAnalysis(supabase: any, leadId: string, userId: string, call: any, phone: string): Promise<void> {
  const data = call.call_analysis?.custom_analysis_data;
  if (!data || typeof data !== 'object') return;
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const name = text(data.caller_name);
  const email = text(data.caller_email);
  const fields: Record<string, unknown> = { raw_data: call };
  if (name) {
    const [first, ...rest] = name.split(/\s+/);
    fields.first_name = first;
    fields.last_name = rest.join(' ') || null;
  }
  if (email.includes('@')) fields.email = email;

  // Value routing rides in raw_data (no schema change): tier + estimate for the
  // dashboard, and a big job pings the owner by email + SMS.
  const value = await assessLeadValue(supabase, userId, data);
  fields.raw_data = { ...call, value_routing: value };
  const valueLine = value.estimated_value_cents != null
    ? `Estimated job value: ${formatUsd(value.estimated_value_cents)}${value.value_source === 'ai_estimate' ? ' (AI estimate)' : ''}`
    : null;
  const who = name || phone;

  if (data.urgent === true) {
    // Claim before sending: the marker lives in raw_data and the conditional
    // update is atomic, so a retried or duplicate call_analyzed matches no row.
    const { data: claimed, error } = await supabase
      .from('leads')
      .update({ ...fields, raw_data: { ...fields.raw_data as object, urgent_alerted_at: new Date().toISOString() } })
      .eq('id', leadId)
      .is('raw_data->>urgent_alerted_at', null)
      .select('id');
    // A failed claim still alerts: a duplicate email beats a missed arrest call.
    if (!error && !claimed?.length) return;

    const sent = await alertOwner(supabase, userId, `URGENT call: ${who} needs a call back now`, [
      'Your AI receptionist flagged this call as urgent. The caller was told you are being alerted.',
      `Caller: ${name || 'Name not given'}`,
      `Phone: ${phone}`,
      ...(email ? [`Email: ${email}`] : []),
      `Reason: ${text(data.urgency_reason) || 'not captured'}`,
      `Practice area: ${text(data.practice_area) || 'not captured'}`,
      ...(valueLine ? [valueLine] : []),
      'Please call them back right away.',
      'Open it in Boltcall: https://boltcall.org/dashboard/leads',
    ], { urgent: true });
    await smsOwner(supabase, userId, `Boltcall URGENT: ${who} (${phone}) needs a call back now. ${text(data.urgency_reason)}`.trim());
    if (!sent) await notifyError('retell-webhook: urgent owner alert not sent', 'alertOwner returned false', { callId: call.call_id, userId });
    return;
  }

  if (value.tier !== 'high' && value.tier !== 'out_of_scope') {
    await supabase.from('leads').update(fields).eq('id', leadId);
    return;
  }

  // Same once-per-call claim as the urgent path, on its own marker.
  const { data: claimed, error } = await supabase
    .from('leads')
    .update({ ...fields, raw_data: { ...fields.raw_data as object, value_alerted_at: new Date().toISOString() } })
    .eq('id', leadId)
    .is('raw_data->>value_alerted_at', null)
    .select('id');
  if (error) {
    // Lead details must still land; skip the alert rather than risk repeats.
    await notifyError('retell-webhook: value-routing claim failed', error, { callId: call.call_id, userId });
    return;
  }
  if (!claimed?.length) return;

  const service = value.service_requested || 'not captured';
  if (value.tier === 'high') {
    // 'high' always carries an estimate (classifyLeadValue), so the amount is set.
    const amount = formatUsd(value.estimated_value_cents!);
    await alertOwner(supabase, userId, `Big job (~${amount}): ${who}, call them back first`, [
      'Your AI receptionist just spoke with a caller whose job is above your big-job alert amount.',
      `Caller: ${name || 'Name not given'}`,
      `Phone: ${phone}`,
      ...(email ? [`Email: ${email}`] : []),
      `Service: ${service}`,
      ...(valueLine ? [valueLine] : []),
      `Your alert amount: ${value.threshold_cents != null ? formatUsd(value.threshold_cents) : 'not set'}`,
      'Call them back yourself before a competitor does.',
      'Open it in Boltcall: https://boltcall.org/dashboard/leads',
    ], { urgent: true });
    await smsOwner(supabase, userId, `Boltcall big job: ${who} (${phone}), ${service}, ~${amount}. Call them back first.`);
    return;
  }

  await alertOwner(supabase, userId, `Out of scope call: ${who} asked for ${service}`, [
    'Your AI receptionist spoke with a caller who needs something you do not offer.',
    `Caller: ${name || 'Name not given'}`,
    `Phone: ${phone}`,
    `Asked for: ${service}`,
    'No action needed. If you know someone who does this work, you could pass it on.',
    'Open it in Boltcall: https://boltcall.org/dashboard/leads',
  ]);
}

// ─── Response-time proof widget (Task 9) ────────────────────────────────────
// Independent of the missed-call/outcome pipelines above — correlates a
// call_ended event against response_time_demos by call_id, computes answer
// latency, and emails the report. No-ops for every call that isn't one of
// these demo calls (the DB lookup simply finds nothing).

async function sendResponseTimeReportEmail(to: string, latencyMs: number): Promise<void> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) throw new Error('BREVO_API_KEY not configured');

  const fromEmail = process.env.BREVO_FROM_EMAIL || 'noamj@boltcall.org';
  const fromName = process.env.BREVO_FROM_NAME || 'Boltcall';
  const seconds = (latencyMs / 1000).toFixed(1);

  const html = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#f9fafb;color:#111827;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f9fafb;padding:32px 16px;">
    <tr><td align="center">
      <table width="540" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;">
        <tr><td style="background:#1d4ed8;padding:24px 32px;">
          <p style="margin:0;font-size:18px;font-weight:700;color:#ffffff;letter-spacing:-0.5px;">Boltcall</p>
        </td></tr>
        <tr><td style="padding:32px;">
          <h1 style="margin:0 0 8px;font-size:22px;font-weight:700;color:#111827;">Boltcall answered your test call in ${seconds}s</h1>
          <p style="margin:0 0 24px;font-size:15px;color:#6b7280;line-height:1.6;">
            Most local businesses miss the call entirely or take 4+ minutes to call back.
            The first business to respond usually wins the job — here's what instant response is worth to you.
          </p>
          <a href="https://boltcall.org/pricing" style="display:inline-block;background:#1d4ed8;color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;font-size:15px;">
            See Boltcall Plans →
          </a>
        </td></tr>
        <tr><td style="padding:16px 32px;border-top:1px solid #e5e7eb;">
          <p style="margin:0;font-size:12px;color:#9ca3af;">You requested this test call at boltcall.org. © 2026 Boltcall</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  const response = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      sender: { name: fromName, email: fromEmail },
      to: [{ email: to }],
      subject: `Boltcall answered your test call in ${seconds}s`,
      htmlContent: html,
    }),
  });

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(`Brevo error ${response.status}: ${data.message || 'unknown'}`);
  }
}

async function correlateResponseTimeDemo(call: any): Promise<void> {
  const callId = call.call_id;
  if (!callId) return;

  const supabase = getServiceSupabase();
  const { data: demo } = await supabase
    .from('response_time_demos')
    .select('id, email, dialed_at, status')
    .eq('call_id', callId)
    .maybeSingle();
  if (!demo || demo.status !== 'dialed') return;

  const answered = call.call_status === 'ended' && (call.duration_ms || 0) > 0;
  if (!answered) {
    await supabase.from('response_time_demos').update({ status: 'no_answer' }).eq('id', demo.id);
    return;
  }

  const dialedAtMs = new Date(demo.dialed_at).getTime();
  const answeredAtMs = typeof call.start_timestamp === 'number' ? call.start_timestamp : Date.now();
  const latencyMs = Math.max(0, answeredAtMs - dialedAtMs);

  await supabase
    .from('response_time_demos')
    .update({
      status: 'answered',
      answered_at: new Date(answeredAtMs).toISOString(),
      latency_ms: latencyMs,
    })
    .eq('id', demo.id);

  try {
    await sendResponseTimeReportEmail(demo.email, latencyMs);
    await supabase.from('response_time_demos').update({ status: 'report_sent' }).eq('id', demo.id);
  } catch (err) {
    console.error('[retell-webhook] Response-time report email failed:', err);
  }
}

const handler: Handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers, body: '' };
  }

  if (event.httpMethod !== 'POST') {
    return {
      statusCode: 405,
      headers,
      body: JSON.stringify({ error: 'Method not allowed' }),
    };
  }

  // Verify Retell signature. Fail-closed: any hosted deploy (RETELL_API_KEY
  // set OR NODE_ENV=production OR Netlify CONTEXT set) requires both a
  // signature header and a valid HMAC. Only fully-local dev (no key, no
  // NODE_ENV, no Netlify context) is allowed to skip a missing signature so
  // curl-based smoke tests still work.
  const sigResult = verifyRetellSignature(event.body || '', event.headers as Record<string, string | undefined>);
  if (sigResult === 'invalid') {
    console.warn('[retell-webhook] Invalid signature — rejecting request');
    return { statusCode: 401, headers, body: JSON.stringify({ error: 'Invalid webhook signature' }) };
  }
  const signatureRequired =
    !!process.env.RETELL_API_KEY ||
    process.env.NODE_ENV === 'production' ||
    !!process.env.CONTEXT;
  if (sigResult === 'missing' && signatureRequired) {
    console.warn('[retell-webhook] Missing signature while webhook signing is required — rejecting');
    return { statusCode: 401, headers, body: JSON.stringify({ error: 'Webhook signature required' }) };
  }

  let payload: any;
  try {
    payload = JSON.parse(event.body || '{}');
  } catch {
    return {
      statusCode: 400,
      headers,
      body: JSON.stringify({ error: 'Invalid JSON body' }),
    };
  }

  try {
    // Retell sends { event: "call_ended", call: { ... } }
    // Some Retell versions send the call object directly
    const call = payload.call || payload;

    if (!call.call_id) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'No call_id in payload' }),
      };
    }

    if (['homepage_demo', 'facebook-dm-demo'].includes(call.metadata?.source)) {
      if (!['call_ended', 'call_analyzed'].includes(payload.event)) {
        return { statusCode: 200, headers, body: JSON.stringify({ ok: true, skipped: true }) };
      }
      // Demonstrations must never enroll a prospect, send follow-ups, or be
      // evaluated as real booked revenue. Await storage before acknowledging.
      const { error } = await getServiceSupabase().from('retell_calls').upsert({
        call_id: call.call_id,
        retell_agent_id: call.agent_id,
        vertical: 'other',
        outcome: 'no_outcome',
        started_at: call.start_timestamp ? new Date(call.start_timestamp).toISOString() : null,
        ended_at: call.end_timestamp ? new Date(call.end_timestamp).toISOString() : null,
        duration_s: (call.duration_ms || 0) / 1000,
        call_type: call.call_type,
        retell_payload: call,
      }, { onConflict: 'call_id' });
      if (error) return { statusCode: 500, headers, body: JSON.stringify({ error: 'Demo outcome could not be saved' }) };
      return { statusCode: 200, headers, body: JSON.stringify({ ok: true, demo: true, call_id: call.call_id }) };
    }

    // Fire-and-forget — no-ops for every call that isn't a response-time
    // proof demo call (see correlateResponseTimeDemo above).
    void correlateResponseTimeDemo(call).catch(err => {
      console.error('[retell-webhook] Response-time correlation failed (non-blocking):', err);
      notifyError('retell-webhook: response-time-report', err, { callId: call.call_id });
    });

    // Detect direction — Retell sets call_type to 'outbound_api' for API-initiated calls
    const isOutbound = call.direction === 'outbound' || call.call_type === 'outbound_api' || call.call_type === 'outbound_phone_call';
    // Lead's phone: to_number for outbound (we called them), from_number for inbound (they called us)
    const contactPhone = isOutbound ? (call.to_number || null) : (call.from_number || null);
    // Legacy alias used in the rest of this file
    const callerPhone = contactPhone;
    const callSource = String(call.metadata?.source ?? '');
    const adNoAnswerSources = new Set([
      'facebook_ads',
      'facebook_lead_ad',
      'google_ads',
      'google_lead_form',
    ]);
    // Trigger type for enrollment — null means skip enrollment (follow-up retries, campaigns, etc.)
    const triggerType: 'missed_call' | 'website_no_answer' | 'ad_no_answer' | null = (() => {
      if (!isOutbound) return 'missed_call';
      if (!callSource || callSource === 'followup_sequence' || callSource === 'reactivation') return null;
      if (adNoAnswerSources.has(callSource)) return 'ad_no_answer';
      return 'website_no_answer';
    })();
    const agentId = call.agent_id;

    if (!agentId) {
      console.log('[retell-webhook] No agent_id, skipping');
      return { statusCode: 200, headers, body: JSON.stringify({ ok: true, skipped: true }) };
    }

    // Check if this is a missed call
    if (!isMissedCall(call)) {
      console.log(`[retell-webhook] Call ${call.call_id} is not a missed call (status=${call.call_status}, duration=${call.duration_ms}ms)`);

      // Fire call_completed webhook for non-missed calls
      if (call.call_status === 'ended' && (call.duration_ms || 0) > 0) {
        let outcomeTrigger: Promise<void> | undefined;
        const supabaseForWebhook = getServiceSupabase();
        // Look up agent owner by direct retell_agent_id column first, then
        // fall back to legacy api_keys.retell_agent_id JSONB path. Newer
        // rows have api_keys = {}, so the JSONB-only filter would miss them.
        const safeAgentId = sanitizeRetellAgentId(agentId);
        if (!safeAgentId) {
          console.warn('[retell-webhook] Rejecting malformed agent_id in completed-call path:', agentId);
          return { statusCode: 200, headers, body: JSON.stringify({ ok: true, skipped: true, reason: 'invalid_agent_id' }) };
        }
        const { data: agentOwner, error: ownerError } = await supabaseForWebhook
          .from('agents')
          .select('user_id')
          .or(buildAgentOwnerOrFilter(safeAgentId))
          .limit(1)
          .maybeSingle();
        // Nothing is saved yet, so a 500 is safe: Retell sends the call again.
        if (ownerError) throw new Error(`Agent owner lookup failed: ${ownerError.message}`);
        if (!agentOwner && !isOutbound && contactPhone) {
          await notifyError('retell-webhook: Agent owner not found (answered call)', 'No matching agent row', { agentId, callId: call.call_id });
        }
        if (agentOwner?.user_id) {
          // Lead answered — cancel any active no-answer follow-up enrollments for this number
          const answeredPhone = isOutbound ? call.to_number : call.from_number;
          if (answeredPhone && (call.duration_ms || 0) >= MISSED_CALL_THRESHOLD_MS) {
            supabaseForWebhook
              .from('followup_enrollments')
              .update({ status: 'completed', completed_at: new Date().toISOString() })
              .eq('contact_phone', answeredPhone)
              .eq('user_id', agentOwner.user_id)
              .eq('status', 'active')
              .then(({ error }) => {
                if (error) console.error('[retell-webhook] Failed to cancel enrollments on answer:', error);
                else console.log(`[retell-webhook] Cancelled follow-up enrollments for answered call: ${maskPhone(answeredPhone)}`);
              });
          }

          let duplicateLead = false;
          // Create a lead and sync to connected CRMs (fire-and-forget)
          if (contactPhone) {
            const supabaseForLead = getServiceSupabase();
            // The existing primary key makes concurrent event retries atomic
            // without a read-before-insert race or a schema migration.
            const digest = createHash('sha256').update(JSON.stringify(['retell-call', agentOwner.user_id, call.call_id])).digest('hex');
            const leadId = `${digest.slice(0, 8)}-${digest.slice(8, 12)}-5${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
            const { error: leadError } = await supabaseForLead
              .from('leads')
              .insert({
                id: leadId,
                phone: contactPhone,
                source: 'ai_call',
                status: 'new',
                user_id: agentOwner.user_id,
                raw_data: call,
              });
            if (leadError?.code === '23505') {
              duplicateLead = true;
            }
            if (leadError && !duplicateLead) throw new Error('Completed call lead could not be persisted');
            // ponytail: phone calls only; the lead row is the idempotency anchor, so web calls get no urgent alert.
            try {
              await applyCallAnalysis(supabaseForLead, leadId, agentOwner.user_id, call, contactPhone);
            } catch (err) {
              // Non-blocking: a throw here would 500 the event, and Retell's retry lands on the duplicate-lead path that skips CRM sync + webhooks.
              console.error('[retell-webhook] applyCallAnalysis failed (non-blocking):', err);
              await notifyError('retell-webhook: call-analysis/urgent-alert', err, { callId: call.call_id, userId: agentOwner.user_id });
            }

            const baseUrl = process.env.URL || process.env.DEPLOY_URL || 'https://boltcall.org';
            if (!duplicateLead) fetch(`${baseUrl}/.netlify/functions/integration-sync`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                ...(process.env.INTERNAL_API_SECRET || process.env.INTERNAL_WEBHOOK_SECRET
                  ? { 'x-internal-secret': process.env.INTERNAL_API_SECRET || process.env.INTERNAL_WEBHOOK_SECRET || '' }
                  : {}),
              },
              body: JSON.stringify({
                action: 'sync_lead',
                userId: agentOwner.user_id,
                lead: {
                  name: null,
                  first_name: null,
                  last_name: null,
                  phone: contactPhone,
                  email: null,
                  source: 'ai_call',
                  status: 'new',
                  notes: call.call_analysis?.call_summary || null,
                },
              }),
            }).catch(err => {
              console.error('[retell-webhook] Completed call CRM sync failed:', err);
              notifyError('retell-webhook: crm-sync', err, { callId: call.call_id, userId: agentOwner.user_id });
            });
          }

          if (!duplicateLead) fireWebhooks(agentOwner.user_id, 'call_completed', {
            id: call.call_id,
            caller_number: contactPhone,
            duration_seconds: Math.round((call.duration_ms || 0) / 1000),
            summary: call.call_analysis?.call_summary || null,
            sentiment: call.call_analysis?.user_sentiment || null,
          });

          // ── Outcome evaluation: record win or trigger self-heal ──────────
          // Retell sends call_ended then call_analyzed for the same call; evaluate
          // once, on the analyzed event (final call_analysis). Event-less legacy
          // payloads still evaluate.
          if (payload.event !== 'call_ended') {
            outcomeTrigger = triggerOutcomeEvaluation(call, agentId, agentOwner.user_id);
          }
        }

        // ── Self-improvement loop: score every completed call ─────────────
        // scorer writes to retell_calls + retell_call_scores; runs in parallel
        // with the outcome evaluation, both awaited (bounded) before we return.
        const baseUrl = process.env.URL || process.env.DEPLOY_URL || 'https://boltcall.org';
        await Promise.all([
          outcomeTrigger,
          dispatchInternal(`${baseUrl}/.netlify/functions/retell-call-scorer`, { call }, 'call-scorer', call.call_id, agentOwner?.user_id),
        ]);
      }

      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ ok: true, missed: false, outcomeEvaluationTriggered: payload.event !== 'call_ended' }),
      };
    }

    console.log(`[retell-webhook] Missed call detected: ${call.call_id}, from=${maskPhone(callerPhone)}, status=${call.call_status}, duration=${call.duration_ms}ms`);

    if (!callerPhone) {
      console.log('[retell-webhook] No caller phone number, skipping text-back');
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ ok: true, missed: true, textback: false, reason: 'no_caller_phone' }),
      };
    }

    const supabase = getServiceSupabase();

    // Step 1: Look up agent owner — direct column primary, legacy JSONB fallback
    const safeAgentIdMissed = sanitizeRetellAgentId(agentId);
    if (!safeAgentIdMissed) {
      console.warn('[retell-webhook] Rejecting malformed agent_id in missed-call path:', agentId);
      return { statusCode: 200, headers, body: JSON.stringify({ ok: true, missed: true, textback: false, reason: 'invalid_agent_id' }) };
    }
    const { data: agentRow, error: agentError } = await supabase
      .from('agents')
      .select('user_id')
      .or(buildAgentOwnerOrFilter(safeAgentIdMissed))
      .limit(1)
      .maybeSingle();

    if (agentError) throw new Error(`Agent owner lookup failed: ${agentError.message}`);
    if (!agentRow) {
      console.error('[retell-webhook] Could not find agent owner for', agentId);
      await notifyError('retell-webhook: Agent owner not found (missed call)', 'No matching agent row', {
        agentId, callerPhone: callerPhone || 'unknown', callId: call.call_id, callStatus: call.call_status,
      });
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ ok: true, missed: true, textback: false, reason: 'agent_not_found' }),
      };
    }

    const userId = agentRow.user_id;

    // No automatic text goes out on these paths, so a person has to follow up.
    // call_analyzed repeats call_ended for the same call: alert on the first only.
    const alertOwnerOfMissedCall = async () => {
      if (payload.event === 'call_analyzed') return;
      const sent = await alertOwner(supabase, userId, `Missed call: ${callerPhone}`, [
        isOutbound
          ? 'Boltcall called this lead, but they did not answer. No automatic text was sent.'
          : 'This caller hung up before Boltcall could help them. No automatic text was sent.',
        `Phone: ${callerPhone}`,
        'Please call them back as soon as you can.',
        'Open it in Boltcall: https://boltcall.org/dashboard/leads',
      ]);
      if (!sent) console.warn('[retell-webhook] Missed-call owner alert not sent', call.call_id);
    };

    // Step 2: Check missed call config
    const { data: featureRow } = await supabase
      .from('business_features')
      .select('missed_call_config')
      .eq('user_id', userId)
      .single();

    const config = (featureRow?.missed_call_config || {}) as Record<string, any>;

    // Step 3: Link to an existing lead for inbound missed calls, or create one.
    // Previously inserted a fresh `leads` row on every missed call with no
    // dedup — a caller who called twice without booking spawned two rows.
    let lead: { id: string } | null = null;
    if (!isOutbound) {
      const { data: existingMissedLead } = await supabase
        .from('leads')
        .select('id')
        .eq('phone', callerPhone)
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (existingMissedLead) {
        lead = existingMissedLead;
      } else {
        const { data: newLead, error: leadError } = await supabase
          .from('leads')
          .insert({
            first_name: null,
            last_name: null,
            phone: callerPhone,
            source: 'missed_call',
            status: 'pending',
            user_id: userId,
            raw_data: call,
          })
          .select('id')
          .single();
        if (leadError) {
          console.error('[retell-webhook] Failed to create lead:', leadError);
          await notifyError('retell-webhook: Lead creation failed', leadError, {
            callerPhone, userId, callId: call.call_id, callStatus: call.call_status,
          });
        } else {
          lead = newLead;
        }
      }
    } else {
      const metadataLeadId = typeof call.metadata?.lead_id === 'string' ? call.metadata.lead_id : null;
      if (metadataLeadId) {
        lead = { id: metadataLeadId };
      } else {
        // For outbound no-answers, look up the existing lead by phone.
        const { data: existingLead } = await supabase
          .from('leads')
          .select('id')
          .eq('phone', callerPhone)
          .eq('user_id', userId)
          .order('created_at', { ascending: false })
          .limit(1)
          .single();
        lead = existingLead ?? null;
      }
    }

    // Fire missed_call webhook
    fireWebhooks(userId, 'missed_call', {
      id: call.call_id,
      caller_number: callerPhone,
      caller_name: null,
      duration_seconds: 0,
      reason: call.call_status === 'ended' ? 'short_call' : 'no_answer',
      called_at: new Date().toISOString(),
      lead_id: lead?.id || null,
    });

    // Sync lead to connected CRMs (fire-and-forget)
    if (lead?.id && userId) {
      const baseUrl = process.env.URL || process.env.DEPLOY_URL || 'https://boltcall.org';
      fetch(`${baseUrl}/.netlify/functions/integration-sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(process.env.INTERNAL_API_SECRET || process.env.INTERNAL_WEBHOOK_SECRET
            ? { 'x-internal-secret': process.env.INTERNAL_API_SECRET || process.env.INTERNAL_WEBHOOK_SECRET || '' }
            : {}),
        },
        body: JSON.stringify({
          action: 'sync_lead',
          userId,
          lead: {
            name: null,
            first_name: null,
            last_name: null,
            phone: callerPhone,
            email: null,
            source: 'missed_call',
            status: 'pending',
            notes: `Missed call - ${call.call_status} (${call.duration_ms || 0}ms)`,
          },
        }),
      }).catch(err => {
        console.error('[retell-webhook] CRM sync failed (non-blocking):', err);
      });
    }

    let sequenceControlledTextback = false;
    let sequenceScheduledImmediateTextback = false;
    let sequenceEnrollmentCount = 0;

    const metadataContactName =
      typeof call.metadata?.name === 'string' ? call.metadata.name
        : typeof call.metadata?.full_name === 'string' ? call.metadata.full_name
          : typeof call.metadata?.first_name === 'string' ? call.metadata.first_name
            : null;

    // Auto-enroll in the matching follow-up sequence (skip for follow-up retries and campaigns).
    // When a sequence exists, it owns the no-answer follow-up so the legacy
    // missed-call text-back cannot duplicate the first user-controlled SMS.
    if (lead?.id && triggerType) {
      try {
        const { data: sequences } = await supabase
          .from('followup_sequences')
          .select('id')
          .eq('user_id', userId)
          .eq('trigger_event', triggerType)
          .eq('is_active', true);

        if (sequences && sequences.length > 0) {
          // Dedup: an active enrollment for this number already owns the
          // follow-up. A second missed call must not double-enroll — that
          // means duplicate texts to the same lead.
          const { data: activeEnrollment } = await supabase
            .from('followup_enrollments')
            .select('id')
            .eq('user_id', userId)
            .eq('contact_phone', callerPhone)
            .eq('status', 'active')
            .limit(1)
            .maybeSingle();

          if (activeEnrollment) {
            console.log(`[retell-webhook] Skipping enrollment — active enrollment already exists for ${maskPhone(callerPhone)}`);
            sequenceControlledTextback = true;
          } else {
          for (const seq of sequences) {
            // Get the first step's delay to calculate next_step_at
            const { data: firstStep } = await supabase
              .from('followup_sequence_steps')
              .select('delay_minutes')
              .eq('sequence_id', seq.id)
              .eq('step_order', 1)
              .eq('is_active', true)
              .single();

            if (!firstStep) continue;

            const firstSequenceStep = firstStep as {
              channel?: string;
              delay_minutes?: number;
              template?: string;
            };
            const firstDelayMinutes = firstSequenceStep.delay_minutes ?? 1440;
            const fireFirstSmsNow = firstSequenceStep.channel === 'sms' && firstDelayMinutes <= 0;
            let currentStep = 0;
            let enrollmentStatus = 'active';
            let nextStepAt: string | null = new Date(Date.now() + firstDelayMinutes * 60 * 1000).toISOString();
            let completedAt: string | null = null;

            if (fireFirstSmsNow) {
              const scheduledNow = new Date().toISOString();
              const { error: firstMessageError } = await supabase.from('scheduled_messages').insert({
                type: 'followup',
                channel: 'sms',
                recipient_phone: callerPhone,
                message_body: substituteFollowupTemplate(firstSequenceStep.template || '', metadataContactName),
                scheduled_for: scheduledNow,
                status: 'scheduled',
                user_id: userId,
                metadata: {
                  call_id: call.call_id,
                  call_status: call.call_status,
                  duration_ms: call.duration_ms,
                  lead_id: lead.id,
                  sequence_id: seq.id,
                  sequence_step_order: 1,
                  trigger_event: triggerType,
                },
              });

              if (firstMessageError) {
                console.error('[retell-webhook] Failed to schedule first sequence SMS:', firstMessageError);
                await notifyError('retell-webhook: First sequence SMS scheduling failed', firstMessageError, {
                  callerPhone, userId, callId: call.call_id, sequenceId: seq.id,
                });
                continue;
              }

              currentStep = 1;
              sequenceScheduledImmediateTextback = true;

              const { data: secondStep } = await supabase
                .from('followup_sequence_steps')
                .select('delay_minutes')
                .eq('sequence_id', seq.id)
                .eq('step_order', 2)
                .eq('is_active', true)
                .single();

              if (secondStep) {
                nextStepAt = new Date(Date.now() + secondStep.delay_minutes * 60 * 1000).toISOString();
              } else {
                enrollmentStatus = 'completed';
                nextStepAt = null;
                completedAt = scheduledNow;
              }
            }

            const enrollmentInsert: Record<string, any> = {
              sequence_id: seq.id,
              user_id: userId,
              lead_id: lead.id,
              contact_name: null,
              contact_phone: callerPhone,
              contact_email: null,
              current_step: currentStep,
              status: enrollmentStatus,
              next_step_at: nextStepAt,
            };
            if (completedAt) enrollmentInsert.completed_at = completedAt;

            const { error: enrollmentError } = await supabase.from('followup_enrollments').insert(enrollmentInsert);

            if (enrollmentError) {
              if ((enrollmentError as { code?: string }).code === '23505') {
                // Lost the race to a concurrent webhook — the winner's
                // enrollment owns the follow-up. Not an error.
                console.log(`[retell-webhook] Enrollment race lost for ${maskPhone(callerPhone)} (unique index) — skipping`);
                sequenceControlledTextback = true;
                continue;
              }
              console.error('[retell-webhook] Failed to enroll no-answer sequence:', enrollmentError);
              await notifyError('retell-webhook: Follow-up enrollment failed', enrollmentError, {
                callerPhone, userId, callId: call.call_id, sequenceId: seq.id,
              });
              continue;
            }

            sequenceEnrollmentCount += 1;
            sequenceControlledTextback = true;
          }
          if (sequenceEnrollmentCount > 0) {
            console.log(`[retell-webhook] Auto-enrolled ${maskPhone(callerPhone)} in ${sequenceEnrollmentCount} ${triggerType} sequence(s)`);
          }
          }
        }
      } catch (enrollErr) {
        console.error('[retell-webhook] Auto-enrollment failed (non-blocking):', enrollErr);
      }
    }

    if (sequenceControlledTextback) {
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          ok: true,
          missed: true,
          textback: sequenceScheduledImmediateTextback,
          textback_source: 'followup_sequence',
          lead_created: !!lead,
          lead_id: lead?.id || null,
          sequence_enrollments: sequenceEnrollmentCount,
        }),
      };
    }

    const adLeadTextbackEnabledByDefault = isOutbound && triggerType === 'ad_no_answer';
    const textbackEnabled = config.enabled === true || (adLeadTextbackEnabledByDefault && config.enabled !== false);

    if (!textbackEnabled) {
      console.log('[retell-webhook] Missed call text-back not enabled for user', userId);
      await alertOwnerOfMissedCall();
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ ok: true, missed: true, lead_created: !!lead, textback: false, reason: 'not_enabled' }),
      };
    }

    // Step 4: Get business name + active phone for template substitution.
    // business_profiles has no phone column — the user's callback number
    // lives in phone_numbers (Boltcall-provisioned Twilio/Retell line).
    const [{ data: profileRow }, { data: phoneRow }] = await Promise.all([
      supabase
        .from('business_profiles')
        .select('business_name')
        .eq('user_id', userId)
        .maybeSingle(),
      supabase
        .from('phone_numbers')
        .select('phone_number')
        .eq('user_id', userId)
        .eq('status', 'active')
        .order('is_primary', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

    const businessName = profileRow?.business_name || 'our business';
    const businessPhone = phoneRow?.phone_number || '';

    // Step 5: Build the SMS message
    const defaultTemplate =
      "Hi! We noticed we missed your call at {{business_name}}. How can we help? Reply to this text or call us back. We're here for you!";
    const template = config.template || defaultTemplate;

    const messageBody = substituteTemplate(template, {
      business_name: businessName,
      business_phone: businessPhone,
    });

    // Step 6: Calculate scheduled time based on delay config
    const delayMinutes = config.delay_minutes ?? 0;
    const scheduledFor = new Date(Date.now() + delayMinutes * 60 * 1000).toISOString();

    // Step 7a: Dedup — don't stack a second text-back if one was already
    // queued or sent to this number in the last 24h (second missed call
    // from the same lead = duplicate texts otherwise). Best-effort: a
    // failed dedup check must never block the text-back itself.
    let recentTextback: { id: string } | null = null;
    try {
      const { data } = await supabase
        .from('scheduled_messages')
        .select('id')
        .eq('user_id', userId)
        .eq('recipient_phone', callerPhone)
        .eq('type', 'missed_call_textback')
        .in('status', ['scheduled', 'sent'])
        .gte('scheduled_for', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString())
        .limit(1)
        .maybeSingle();
      recentTextback = data;
    } catch (dedupErr) {
      console.error('[retell-webhook] Text-back dedup check failed (non-blocking):', dedupErr);
    }

    if (recentTextback) {
      console.log(`[retell-webhook] Text-back deduped — recent message already exists for ${maskPhone(callerPhone)}`);
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ ok: true, missed: true, textback: false, reason: 'deduped', lead_created: !!lead }),
      };
    }

    // Step 7: Insert scheduled message
    const { error: msgError } = await supabase.from('scheduled_messages').insert({
      type: 'missed_call_textback',
      channel: 'sms',
      recipient_phone: callerPhone,
      message_body: messageBody,
      scheduled_for: scheduledFor,
      status: 'scheduled',
      user_id: userId,
      metadata: {
        call_id: call.call_id,
        call_status: call.call_status,
        duration_ms: call.duration_ms,
        lead_id: lead?.id || null,
      },
    });

    if (msgError) {
      console.error('[retell-webhook] Failed to schedule text-back:', msgError);
      await notifyError('retell-webhook: Text-back scheduling failed', msgError, {
        callerPhone, userId, callId: call.call_id, delayMinutes,
      });
      await alertOwnerOfMissedCall();
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          ok: true,
          missed: true,
          textback: false,
          reason: 'schedule_failed',
          lead_created: !!lead,
        }),
      };
    }

    console.log(`[retell-webhook] Text-back scheduled for ${maskPhone(callerPhone)} at ${scheduledFor}`);

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        ok: true,
        missed: true,
        textback: true,
        lead_created: !!lead,
        lead_id: lead?.id || null,
        scheduled_for: scheduledFor,
      }),
    };
  } catch (err) {
    console.error('[retell-webhook] Error:', err);
    await notifyError('retell-webhook: Unhandled exception', err);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({
        error: 'Call webhook processing failed. Our team has been notified.',
      }),
    };
  }
};

export const testHandler = handler;
export default withLegacyHandler(handler);
