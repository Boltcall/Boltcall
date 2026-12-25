import { Handler } from '@netlify/functions';
import { createClient } from '@supabase/supabase-js';
import Retell from 'retell-sdk';
import { alertOwner, notifyError } from './_shared/notify';
import { getSupabase } from './_shared/token-utils';
import { fireWebhooks } from './_shared/fire-webhooks';
import { authenticateApiKey } from './_shared/validate-api-key';
import { verifyFacebookSignature } from './_shared/verify-signatures';
import { handleInboundLead } from './_shared/lead-response-service';
import { withLegacyHandler } from './_shared/runtime-compat';
import { consumePublicRateLimit, getClientIp, hashRateLimitKey } from './_shared/public-rate-limit';

/**
 * Lead Webhook — receives leads from external sources and inserts into Supabase `leads` table.
 *
 * Supported sources:
 *   1. Generic / Web Form (POST): { name, email, phone, source, user_id }
 *   2. Facebook Leadgen webhook (POST): { entry[].changes[].value.leadgen_id }
 *   3. Facebook webhook verification (GET): hub.mode, hub.verify_token, hub.challenge
 *
 * Environment variables:
 *   - SUPABASE_URL (or VITE_SUPABASE_URL) — Supabase project URL
 *   - SUPABASE_SERVICE_KEY — Supabase service-role key (NOT the anon key)
 *   - FB_APP_ID — Facebook App ID (for fetching lead details)
 *   - FB_WEBHOOK_VERIFY_TOKEN — shared secret for Facebook webhook verification
 *   - WEBHOOK_SECRET — (optional) global shared secret for form-based lead submissions
 *
 * Security model for generic/web-form submissions:
 *   - Requests authenticated via API key (Authorization: Bearer bc_...) are trusted — the
 *     authenticateApiKey helper validates the key and resolves the userId.
 *   - Unauthenticated requests that supply a raw user_id are validated by checking that the
 *     userId exists in business_profiles. This prevents unknown UUIDs from injecting fake leads.
 *   - Server callers pass a `webhookSecret` field that must match WEBHOOK_SECRET.
 *   - Without one (public embed), submissions are rate limited per IP and per business.
 */

// ponytail: fixed caps; per-business settings if a real firm outgrows 60/hour.
const EMBED_PER_IP = { maxAttempts: 5, windowSeconds: 600 };
const EMBED_PER_BUSINESS = { maxAttempts: 60, windowSeconds: 3600 };

async function publicEmbedLimit(supabase: any, body: any, ip: string) {
  const userId = body.user_id;
  const perIp = await consumePublicRateLimit(supabase, { bucket: 'lead_embed_ip', key: hashRateLimitKey([userId, ip]), ...EMBED_PER_IP });
  if (!perIp.allowed) return perIp;
  const perBusiness = await consumePublicRateLimit(supabase, { bucket: 'lead_embed_business', key: hashRateLimitKey([userId]), ...EMBED_PER_BUSINESS });
  if (perBusiness.statusCode === 429) {
    // Real people may be turned away. Once an hour, so spam cannot flood the owner.
    const alert = await consumePublicRateLimit(supabase, { bucket: 'lead_embed_refused_alert', key: hashRateLimitKey([userId]), maxAttempts: 1, windowSeconds: 3600 });
    if (alert.allowed) {
      await alertOwner(supabase, userId, 'Your website form is turning people away', [
        `It received more than ${EMBED_PER_BUSINESS.maxAttempts} submissions in an hour, so Boltcall is refusing new ones for now. This can be spam, or a very busy hour.`,
        'The first one refused:',
        `Name: ${body.name || [body.first_name, body.last_name].filter(Boolean).join(' ') || 'not given'}`,
        `Phone: ${body.phone || body.phone_number || 'not given'}`,
        `Email: ${body.email || 'not given'}`,
      ], { urgent: true });
    }
  }
  return perBusiness;
}

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Content-Type': 'application/json',
};

// Handle Facebook webhook verification (GET)
function handleFacebookVerification(params: Record<string, string | undefined>) {
  const mode = params['hub.mode'];
  const token = params['hub.verify_token'];
  const challenge = params['hub.challenge'];
  const verifyToken = process.env.FB_WEBHOOK_VERIFY_TOKEN || process.env.FACEBOOK_WEBHOOK_VERIFY_TOKEN;

  if (!verifyToken) {
    return { statusCode: 500, headers, body: JSON.stringify({ error: 'FB_WEBHOOK_VERIFY_TOKEN/FACEBOOK_WEBHOOK_VERIFY_TOKEN not configured' }) };
  }

  if (mode === 'subscribe' && token === verifyToken) {
    // Facebook expects the raw challenge string, not JSON
    return {
      statusCode: 200,
      headers: { ...headers, 'Content-Type': 'text/plain' },
      body: challenge || '',
    };
  }

  return { statusCode: 403, headers, body: JSON.stringify({ error: 'Verification failed' }) };
}

// Fetch lead details from Facebook Graph API using leadgen_id.
// Throws when a retry could work (network, 429, 5xx); null when it cannot.
async function fetchFacebookLeadDetails(leadgenId: string, pageAccessToken: string): Promise<any> {
  // Graph node ids are numeric; anything else could steer the URL (e.g. "me/accounts").
  if (!/^\d{5,}$/.test(leadgenId)) {
    console.warn('[lead-webhook] Rejecting malformed leadgen_id');
    return null;
  }
  const res = await fetch(
    `https://graph.facebook.com/v20.0/${leadgenId}?access_token=${pageAccessToken}`,
    { signal: AbortSignal.timeout(8000) },
  );
  if (res.status === 429 || res.status >= 500) throw new Error(`Facebook Graph API returned ${res.status}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    console.error('Facebook lead fetch failed:', err);
    return null;
  }
  return res.json();
}

// Parse Facebook lead field_data array into a flat object
function parseFacebookFieldData(fieldData: Array<{ name: string; values: string[] }>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const field of fieldData || []) {
    result[field.name.toLowerCase()] = field.values?.[0] || '';
  }
  return result;
}

// Process a Facebook leadgen webhook payload
async function handleFacebookLeadgen(body: any, supabase: any) {
  const results: any[] = [];
  const errors: string[] = [];
  // Set when Meta should send the event again. Leads already saved are matched
  // by external_id, so a resend never calls anyone twice.
  let retry = false;

  for (const entry of body.entry || []) {
    for (const change of entry.changes || []) {
      if (change.field !== 'leadgen') continue;

      const { leadgen_id, page_id } = change.value || {};
      if (!leadgen_id || !page_id) {
        errors.push('Missing leadgen_id or page_id in webhook payload');
        continue;
      }

      // Look up the access token + associated user from facebook_page_connections.
      // Column is `access_token`, not `page_access_token` — the previous name
      // didn't exist in the schema and caused every FB leadgen lookup to error.
      const { data: connection, error: connErr } = await supabase
        .from('facebook_page_connections')
        .select('access_token, workspace_id, user_id')
        .eq('page_id', page_id)
        .limit(1)
        .maybeSingle();

      if (connErr) {
        retry = true;
        errors.push(`Page connection lookup failed for page_id=${page_id}: ${connErr.message}`);
        continue;
      }
      if (!connection) {
        errors.push(`No facebook_page_connections found for page_id=${page_id}`);
        continue;
      }

      const userId = (connection as any).user_id || (connection as any).workspace_id;
      if (!userId) {
        errors.push(`No user_id or workspace_id found for page_id=${page_id}`);
        continue;
      }

      // Fetch the actual lead details from Facebook
      let leadDetails: any;
      try {
        leadDetails = await fetchFacebookLeadDetails(leadgen_id, (connection as any).access_token);
      } catch (error: any) {
        retry = true;
        errors.push(`Facebook lead fetch failed for leadgen_id=${leadgen_id}: ${error?.message || error}`);
        continue;
      }
      if (!leadDetails) {
        errors.push(`Failed to fetch lead details for leadgen_id=${leadgen_id}`);
        await alertOwner(supabase, userId, 'A Facebook lead needs your attention', [
          'Someone filled in your Facebook lead form, but Boltcall could not read their details, so nobody has called them.',
          'Please open the lead in Meta Business Suite (Leads Center) and call them back.',
          'This usually means the Facebook connection has expired. Reconnect it here: https://boltcall.org/dashboard/integrations',
        ], { urgent: true });
        continue;
      }

      const fields = parseFacebookFieldData(leadDetails.field_data);

      // Parse name into first/last
      let fbFirstName = fields.first_name || '';
      let fbLastName = fields.last_name || '';
      if (!fbFirstName && !fbLastName && fields.full_name) {
        const parts = fields.full_name.trim().split(/\s+/);
        fbFirstName = parts[0] || '';
        fbLastName = parts.slice(1).join(' ') || '';
      }

      const leadRow: Record<string, any> = {
        first_name: fbFirstName || null,
        last_name: fbLastName || null,
        email: fields.email || null,
        phone: fields.phone_number || fields.phone || null,
        source: 'facebook_lead_ad',
        status: 'pending',
        external_id: String(leadgen_id),
        raw_data: { leadgen_id, page_id, fields },
      };
      if (userId) leadRow.user_id = userId;

      // Validate: need at least email or phone
      if (!leadRow.email && !leadRow.phone) {
        errors.push(`Lead ${leadgen_id} has no email or phone`);
        continue;
      }

      const outcome = await handleInboundLead({
        body: leadRow,
        source: 'facebook_lead_ad',
      }, leadResponseDeps(supabase));

      if (outcome.status !== 'captured') {
        retry = true;
        errors.push(`Lead response failed for leadgen_id=${leadgen_id}: ${outcome.warnings.join(', ') || outcome.status}`);
      } else {
        results.push(outcome.lead);
      }

    }
  }

  return { results, errors, retry };
}

function leadResponseDeps(supabase: any) {
  const retellApiKey = process.env.RETELL_API_KEY;
  return {
    supabase,
    retellApiKey,
    retellFactory: retellApiKey ? () => new Retell({ apiKey: retellApiKey }) : undefined,
    fireWebhooks,
    syncCrm: async (lead: Record<string, any>, userId: string, originalBody: Record<string, any>) => {
      const baseUrl = process.env.URL || process.env.DEPLOY_URL || 'https://boltcall.org';
      await fetch(`${baseUrl}/.netlify/functions/integration-sync`, {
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
            name: originalBody.name || null,
            first_name: lead.first_name || null,
            last_name: lead.last_name || null,
            phone: lead.phone || null,
            email: lead.email || null,
            source: lead.source || 'web_form',
            status: lead.status || 'new',
            notes: originalBody.notes || originalBody.message || null,
          },
        }),
      });
    },
  };
}

const handler: Handler = async (event) => {
  // CORS preflight
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers, body: '' };
  }

  // GET — Facebook webhook verification
  if (event.httpMethod === 'GET') {
    return handleFacebookVerification(event.queryStringParameters || {});
  }

  // POST — receive lead data
  if (event.httpMethod === 'POST') {
    let body: any;
    try {
      body = JSON.parse(event.body || '{}');
    } catch {
      return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid JSON body' }) };
    }

    // Detect Facebook leadgen webhook format
    if (body.object === 'page' && body.entry) {
      // Facebook leadgen webhooks are third-party write paths. Reject unsigned
      // payloads before touching customer data or downstream services.
      const fbSig = verifyFacebookSignature(event.body || '', event.headers as Record<string, string | undefined>);
      if (fbSig === 'invalid') {
        console.warn('[lead-webhook] Invalid Facebook signature — rejecting');
        return { statusCode: 401, headers, body: JSON.stringify({ error: 'Invalid X-Hub-Signature-256' }) };
      }
      if (fbSig === 'missing') {
        console.warn('[lead-webhook] Missing Facebook signature while webhook signing is required — rejecting');
        return { statusCode: 401, headers, body: JSON.stringify({ error: 'Webhook signature required' }) };
      }
      try {
        const supabase = getSupabase();
        const { results, errors, retry } = await handleFacebookLeadgen(body, supabase);
        if (errors.length) await notifyError('lead-webhook: Facebook leads not captured', new Error(errors.join('; ')), { retry });
        return {
          statusCode: retry ? 500 : 200,
          headers,
          body: JSON.stringify({
            success: !retry,
            leads_created: results.length,
            leads: results,
            errors: errors.length > 0 ? errors : undefined,
          }),
        };
      } catch (error) {
        console.error('Facebook leadgen processing error:', error);
        await notifyError('lead-webhook: Facebook leadgen processing failed', error);
        return {
          statusCode: 500,
          headers,
          body: JSON.stringify({
            error: 'Facebook lead processing failed. Our team has been notified.',
          }),
        };
      }
    }

    const supabase = getSupabase();

    // Generic / Web Form lead submission
    // Resolve userId from API key if present (Zapier sends bc_ key)
    const auth = await authenticateApiKey(event.headers as Record<string, string>, event.queryStringParameters);
    if (auth.hasKey && !auth.userId) {
      return { statusCode: 401, headers, body: JSON.stringify({ error: auth.error || 'Invalid API key' }) };
    }
    if (auth.userId) body.user_id = auth.userId;

    // Path-based user_id: /.netlify/functions/lead-webhook/{user_id} or /l/{user_id}
    if (!body.user_id && event.path) {
      const uuidMatch = event.path.match(
        /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i,
      );
      if (uuidMatch) body.user_id = uuidMatch[1];
    }

    // Security: if a raw user_id was supplied without an API key, verify it belongs to a real
    // business_profiles row. This prevents anyone who guesses a UUID from injecting fake leads.
    if (!auth.hasKey && body.user_id) {
      // Server-to-server callers send WEBHOOK_SECRET. A wrong secret is rejected.
      // No secret = the public embed (form.js, /l/<user_id>): it cannot carry a
      // secret, so it is capped per IP and per business instead, because each
      // lead can trigger billable outbound Retell calls / SMS.
      const globalSecret = process.env.WEBHOOK_SECRET;
      if (body.webhookSecret !== undefined) {
        if (!globalSecret || body.webhookSecret !== globalSecret) {
          return { statusCode: 401, headers, body: JSON.stringify({ error: 'Unauthorized: invalid webhook secret' }) };
        }
      } else {
        // Honeypot: form.js adds a hidden bc_hp field that people never fill.
        if (body.bc_hp) return { statusCode: 201, headers, body: JSON.stringify({ success: true }) };
        const limit = await publicEmbedLimit(supabase, body, getClientIp(event.headers as Record<string, string | undefined>));
        if (!limit.allowed) {
          // 429 is a real limit; anything else means the limiter itself is down.
          if (limit.statusCode !== 429) await notifyError('lead-webhook: form lead refused, rate limiter unavailable', new Error(`status ${limit.statusCode}`), { userId: body.user_id });
          return { statusCode: limit.statusCode, headers: { ...headers, ...(limit.retryAfterSeconds ? { 'Retry-After': String(limit.retryAfterSeconds) } : {}) }, body: JSON.stringify({ error: 'Too many submissions. Try again later.' }) };
        }
      }
      delete body.webhookSecret;
      delete body.bc_hp;

      // Confirm the userId maps to a real user
      const { data: profile, error: profileErr } = await supabase
        .from('business_profiles')
        .select('user_id')
        .eq('user_id', body.user_id)
        .limit(1)
        .maybeSingle();

      if (profileErr) {
        await notifyError('lead-webhook: form lead refused, business lookup failed', profileErr, { userId: body.user_id });
        return { statusCode: 500, headers, body: JSON.stringify({ error: 'Something went wrong. Please try again.' }) };
      }
      if (!profile) {
        return { statusCode: 401, headers, body: JSON.stringify({ error: 'Unauthorized: unknown user' }) };
      }
    }

    // Validate: need at least email or phone
    if (!body.email && !body.phone && !body.phone_number) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'At least one of email or phone is required' }),
      };
    }

    try {
      const outcome = await handleInboundLead({
        body,
        source: body.source || 'website_form',
      }, leadResponseDeps(supabase));

      if (outcome.status === 'rejected') {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({ error: outcome.warnings.join(', ') || 'Lead rejected', outcome }),
        };
      }

      if (outcome.status === 'failed') {
        await notifyError('lead-webhook: Lead processing failed', new Error(outcome.warnings.join(', ') || 'lead processing failed'), {
          source: body.source || 'website_form',
          email: body.email || 'none',
          phone: body.phone || body.phone_number || 'none',
        });
        return {
          statusCode: 500,
          headers,
          body: JSON.stringify({ error: 'Failed to insert lead. Our team has been notified.', outcome }),
        };
      }

      return {
        statusCode: 201,
        headers,
        body: JSON.stringify({ success: true, lead: outcome.lead, outcome }),
      };
    } catch (error) {
      console.error('Lead webhook error:', error);
      await notifyError('lead-webhook: Unhandled exception', error);
      return {
        statusCode: 500,
        headers,
        body: JSON.stringify({
          error: 'Lead processing failed. Our team has been notified.',
        }),
      };
    }

  }

  return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };
};

export const testHandler = handler;
export default withLegacyHandler(handler);
