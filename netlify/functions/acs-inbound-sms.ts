import { Handler, HandlerEvent } from '@netlify/functions';
import { maskPhone } from './_shared/redact-secrets';
import { createClient } from '@supabase/supabase-js';
import * as crypto from 'crypto';
import { alertOwner, notifyError } from './_shared/notify';
import { withLegacyHandler } from './_shared/runtime-compat';
import { isOptIn, isOptOut, recordOptOut, removeOptOut } from './_shared/sms-optout';
import { isLocalDev } from './_shared/prod-detect';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || 'https://puszjwovldwgitfpsnfm.supabase.co';

function getServiceClient() {
  return createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function buildThreadId(phone1: string, phone2: string): string {
  return [phone1, phone2].sort().join('_');
}

function getHeader(headers: Record<string, string | undefined>, name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) return value;
  }
  return undefined;
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

function validateAcsSecret(event: HandlerEvent): boolean {
  const expected = process.env.ACS_EVENTGRID_SECRET || process.env.AZURE_EVENTGRID_WEBHOOK_SECRET || '';
  if (!expected) return isLocalDev();

  const headers = event.headers as Record<string, string | undefined>;
  const provided =
    getHeader(headers, 'x-acs-webhook-secret') ||
    getHeader(headers, 'x-eventgrid-secret') ||
    event.queryStringParameters?.secret ||
    '';

  return Boolean(provided) && safeEqual(expected, provided);
}

/**
 * ACS Inbound SMS Webhook (Azure Event Grid)
 *
 * Replaces twilio-inbound-sms.ts for ACS.
 * Configure this URL as the Event Grid webhook endpoint for the
 * Microsoft.Communication.SMSReceived event on your ACS resource.
 *
 * Handles:
 *   - Microsoft.EventGrid.SubscriptionValidationEvent  (required handshake)
 *   - Microsoft.Communication.SMSReceived              (inbound SMS)
 */
const handler: Handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: 'Method not allowed' };
  }

  let events: any[];
  try {
    events = JSON.parse(event.body || '[]');
    if (!Array.isArray(events)) events = [events];
  } catch {
    return { statusCode: 400, body: 'Invalid JSON' };
  }

  // ── Event Grid validation handshake (one-time, during webhook registration) ──
  const validationEvent = events.find(
    (e: any) => e.eventType === 'Microsoft.EventGrid.SubscriptionValidationEvent'
  );
  if (validationEvent) {
    const validationCode = validationEvent.data?.validationCode;
    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ validationResponse: validationCode }),
    };
  }

  if (!validateAcsSecret(event)) {
    console.warn('[acs-inbound-sms] Rejecting request without valid ACS Event Grid secret');
    return { statusCode: 403, body: 'Forbidden' };
  }

  const supabase = getServiceClient();

  for (const evt of events) {
    if (evt.eventType !== 'Microsoft.Communication.SMSReceived') continue;

    const d = evt.data || {};
    const from: string = d.from || '';
    const to: string = d.to || '';
    const body: string = d.message || '';
    const messageId: string = d.messageId || evt.id || '';

    if (!from || !body) continue;

    console.log(`[acs-inbound-sms] From: ${maskPhone(from)}, To: ${to}`);

    try {
      // Before anything that can fail: a STOP is keyed by the sender alone.
      if (isOptOut(body)) await recordOptOut(supabase, from, null, 'acs-inbound-sms');
      if (isOptIn(body)) await removeOptOut(supabase, from, 'acs-inbound-sms');

      // Look up which user owns the receiving phone number
      const { data: phoneRow, error: phoneError } = await supabase
        .from('phone_numbers')
        .select('user_id, workspace_id')
        .eq('phone_number', to)
        .single();
      // PGRST116 = no such number. Anything else means we could not check.
      if (phoneError && phoneError.code !== 'PGRST116') throw new Error(`Number lookup failed: ${phoneError.message}`);

      const userId = phoneRow?.user_id || null;
      const workspaceId = phoneRow?.workspace_id || null;
      const threadId = buildThreadId(from, to);

      // Store the inbound message (reuse existing sms_conversations table)
      const { data: insertedMsg, error: insertError } = await supabase
        .from('sms_conversations')
        .insert({
          user_id: userId,
          workspace_id: workspaceId,
          direction: 'inbound',
          from_number: from,
          to_number: to,
          body,
          twilio_sid: messageId, // column stores ACS messageId for compat
          status: 'received',
          thread_id: threadId,
        })
        .select('id')
        .single();

      if (isOptOut(body) || isOptIn(body)) {
        if (insertError) await notifyError('acs-inbound-sms: Insert failed', insertError, { from, to });
        continue; // no AI reply, no appointment change
      }

      if (insertError) {
        console.error('[acs-inbound-sms] Insert failed:', insertError);
        await notifyError('acs-inbound-sms: Insert failed', insertError, { from, to });
        if (userId) {
          await alertOwner(supabase, userId, `Text from ${from} was not answered`, [
            'Boltcall could not save this text, so it did not reply.',
            `From: ${from}`,
            `Message: ${body}`,
            'Please reply yourself as soon as you can.',
          ], { urgent: true });
        }
        continue;
      }

      // Appointment confirm/cancel keyword detection
      const lower = body.toLowerCase().trim();
      const isCancel = /^(no|cancel|n|2)$/i.test(lower);

      if (userId && isCancel) {
        const { data: appt } = await supabase
          .from('appointments')
          .select('id, status')
          .eq('user_id', userId)
          .eq('client_phone', from)
          .eq('status', 'confirmed')
          .order('starts_at', { ascending: true })
          .limit(1)
          .single();

        if (appt) {
          await supabase
            .from('appointments')
            .update({ status: 'cancelled', updated_at: new Date().toISOString() })
            .eq('id', appt.id);

          await supabase
            .from('scheduled_messages')
            .update({ status: 'cancelled' })
            .eq('appointment_id', appt.id)
            .eq('status', 'scheduled');
        }
      }

      // Trigger AI auto-reply. Awaited: Netlify freezes the function once it returns.
      if (userId && insertedMsg?.id) {
        const { data: smsSettings } = await supabase
          .from('sms_settings')
          .select('is_enabled')
          .eq('user_id', userId)
          .maybeSingle();

        if (smsSettings?.is_enabled !== false) {
          const siteUrl = process.env.URL || process.env.DEPLOY_URL || '';
          if (siteUrl) {
            await fetch(`${siteUrl}/.netlify/functions/sms-ai-responder`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                ...(process.env.INTERNAL_API_SECRET || process.env.INTERNAL_WEBHOOK_SECRET
                  ? { 'x-internal-secret': process.env.INTERNAL_API_SECRET || process.env.INTERNAL_WEBHOOK_SECRET || '' }
                  : {}),
              },
              body: JSON.stringify({ messageId: insertedMsg.id, userId, action: 'generate' }),
              signal: AbortSignal.timeout(10_000),
            }).then(async (res) => {
              if (!res.ok) await notifyError('acs-inbound-sms: AI responder refused the text', `HTTP ${res.status}`, { messageId: insertedMsg.id, userId });
            }).catch(err => {
              console.error('[acs-inbound-sms] Failed to trigger AI responder:', err);
            });
          }
        }
      }
    } catch (err: any) {
      console.error('[acs-inbound-sms] Error processing event:', err);
      await notifyError('acs-inbound-sms: Event processing failed', err, { from, to });
    }
  }

  return { statusCode: 200, body: '' };
};

export const testHandler = handler;
export default withLegacyHandler(handler);
