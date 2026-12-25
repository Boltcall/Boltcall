import { Handler } from '@netlify/functions';
import { createClient } from '@supabase/supabase-js';
import Retell from 'retell-sdk';
import { deductTokens, TOKEN_COSTS } from './_shared/token-utils';
import { notifyError } from './_shared/notify';
import { authorizeRunner } from './_shared/agency-runner-auth';
import { withLegacyHandler } from './_shared/runtime-compat';
import { resolveTwilioFromNumber, toE164 } from './_shared/twilio-from-number';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || 'https://puszjwovldwgitfpsnfm.supabase.co';
const TWILIO_API_BASE = 'https://api.twilio.com/2010-04-01';

function getServiceClient() {
  return createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY!);
}

async function sendTwilioSms(to: string, message: string, fromNumber: string | null): Promise<{ sid: string } | { error: string }> {
  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;

  if (!accountSid || !authToken || !fromNumber) {
    return { error: 'Twilio credentials not configured' };
  }

  const url = `${TWILIO_API_BASE}/Accounts/${accountSid}/Messages.json`;
  const auth = Buffer.from(`${accountSid}:${authToken}`).toString('base64');

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Authorization': `Basic ${auth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      To: to,
      From: fromNumber,
      Body: message,
    }).toString(),
  });

  const data = await response.json();

  if (!response.ok) {
    return { error: data.message || `Twilio API error: ${response.status}` };
  }

  return { sid: data.sid };
}

// ─── Quiet hours (TCPA) ──────────────────────────────────────────────
// No SMS outside 08:00–21:00 local business time. Deferred messages stay
// `scheduled` and re-enter a later batch, which re-checks — so an imprecise
// defer self-corrects on the next cron run.
const QUIET_END_HOUR = 8;
const QUIET_START_HOUR = 21;

function localHour(tz: string, now: Date = new Date()): number {
  try {
    return parseInt(
      new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: tz }).format(now),
      10
    );
  } catch {
    return now.getUTCHours(); // bad tz string — fall back to UTC
  }
}

// Firm timezone for quiet hours, first usable wins: sms_settings.business_timezone
// (explicit; its column default 'UTC' means "never set"), then the primary
// location's timezone (captured from the browser at setup), then US Eastern.
export function pickTimezone(...candidates: Array<string | null | undefined>): string {
  for (const tz of candidates) {
    if (!tz || tz === 'UTC') continue;
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz });
      return tz;
    } catch {
      // not an IANA zone — try the next candidate
    }
  }
  return 'America/New_York';
}

export function isQuietHours(tz: string, now: Date = new Date()): boolean {
  const h = localHour(tz, now);
  return h >= QUIET_START_HOUR || h < QUIET_END_HOUR;
}

export function nextAllowedSendTime(tz: string, now: Date = new Date()): string {
  const h = localHour(tz, now);
  const hoursUntilOpen = h >= QUIET_START_HOUR ? 24 - h + QUIET_END_HOUR : QUIET_END_HOUR - h;
  const d = new Date(now.getTime() + hoursUntilOpen * 3600_000);
  d.setUTCMinutes(0, 0, 0); // ponytail: hour granularity; half-hour timezones self-correct on re-check
  return d.toISOString();
}

type Db = ReturnType<typeof getServiceClient>;

// Take a message before sending it: push its due time out only if nobody else
// has, so overlapping runs can't both send it. If this run dies mid-send, the
// message comes due again instead of being lost.
const CLAIM_MS = 10 * 60_000;

async function claim(supabase: Db, msg: any): Promise<boolean> {
  const { data, error } = await supabase
    .from('scheduled_messages')
    .update({ scheduled_for: new Date(Date.now() + CLAIM_MS).toISOString() })
    .eq('id', msg.id)
    .eq('status', 'scheduled')
    .eq('scheduled_for', msg.scheduled_for)
    .select('id');
  if (error) throw new Error(`Could not claim message ${msg.id}: ${error.message}`); // the handler alerts; nothing was sent
  return !!data?.length;
}

// An unrecorded send goes out again once its claim runs out, so try twice and alert.
async function markSent(supabase: Db, msg: any, patch: Record<string, unknown>) {
  const update = () => supabase
    .from('scheduled_messages')
    .update({ status: 'sent', sent_at: new Date().toISOString(), ...patch })
    .eq('id', msg.id);
  if (!(await update()).error) return;
  const { error } = await update();
  if (error) await notifyError('message-dispatcher: message sent but could not be marked sent, it may go out twice', error, { messageId: msg.id });
}

const handler: Handler = async (event) => {
  // Support both Netlify scheduled invocations and manual POST calls
  const isScheduled = !event.httpMethod || event.httpMethod === 'POST';
  if (!isScheduled && event.httpMethod !== 'GET') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  // Auth check for manual calls — require secret header (skip for scheduled invocations)
  const dispatcherKey = process.env.DISPATCHER_SECRET;
  const providedKey = event.headers['x-dispatcher-key'] || event.headers['X-Dispatcher-Key'];
  if (!dispatcherKey || providedKey !== dispatcherKey) {
    const authz = await authorizeRunner(event);
    if (!authz.ok) {
      return { statusCode: authz.status, body: JSON.stringify({ error: authz.message }) };
    }
  }

  const supabase = getServiceClient();

  try {
    // Fetch due messages (batch of 50 to avoid timeouts)
    const { data: messages, error: fetchError } = await supabase
      .from('scheduled_messages')
      .select('*')
      .eq('status', 'scheduled')
      .lte('scheduled_for', new Date().toISOString())
      .order('scheduled_for', { ascending: true })
      .limit(50);

    if (fetchError) {
      console.error('[message-dispatcher] Failed to fetch messages:', fetchError);
      await notifyError('message-dispatcher: Failed to fetch due messages', fetchError);
      return { statusCode: 500, body: JSON.stringify({ error: 'Failed to fetch due messages' }) };
    }

    if (!messages || messages.length === 0) {
      return { statusCode: 200, body: JSON.stringify({ processed: 0, sent: 0, failed: 0 }) };
    }

    let sent = 0;
    let failed = 0;
    let deferred = 0;
    let blocked = 0;
    let held = 0; // left for a later run, or taken by another one

    // Batch-load opt-outs and business timezones for the SMS messages in
    // this run (one query each instead of one per message).
    const smsMessages = messages.filter((m) => m.channel === 'sms' && m.recipient_phone);
    // Opt-outs are stored as E.164; recipients are stored however they were typed.
    const smsPhones = [...new Set(smsMessages.flatMap((m) => [m.recipient_phone as string, toE164(m.recipient_phone)]))];
    const smsUserIds = [...new Set(
      messages.filter((m) => m.channel === 'sms' || m.channel === 'call').map((m) => m.user_id).filter(Boolean)
    )];

    const [optoutsRes, tzRes, locRes] = await Promise.all([
      smsPhones.length
        ? supabase.from('sms_optouts').select('phone').in('phone', smsPhones)
        : Promise.resolve({ data: [] as { phone: string }[], error: null }),
      smsUserIds.length
        ? supabase.from('sms_settings').select('user_id, business_timezone').in('user_id', smsUserIds)
        : Promise.resolve({ data: [] as { user_id: string; business_timezone: string | null }[] }),
      smsUserIds.length
        ? supabase.from('locations').select('user_id, timezone').in('user_id', smsUserIds).eq('is_primary', true)
        : Promise.resolve({ data: [] as { user_id: string; timezone: string | null }[] }),
    ]);
    // Without the opt-out list we can't tell who replied STOP, so texts wait for the next run.
    const optoutsUnknown = !!optoutsRes.error;
    if (optoutsRes.error) await notifyError('message-dispatcher: opt-out list unavailable, texts held', optoutsRes.error);
    const optedOut = new Set((optoutsRes.data || []).map((r) => r.phone));
    const tzByUser = new Map(
      (tzRes.data || []).map((r) => [r.user_id, r.business_timezone])
    );
    const locTzByUser = new Map(
      (locRes.data || []).map((r) => [r.user_id, r.timezone])
    );
    const businessTz = (userId: string | null): string =>
      userId ? pickTimezone(tzByUser.get(userId), locTzByUser.get(userId)) : pickTimezone();

    for (const msg of messages) {
      if (msg.channel === 'sms' && optoutsUnknown) { held++; continue; }
      if (!(await claim(supabase, msg))) { held++; continue; }

      if (msg.channel === 'sms' && msg.recipient_phone) {
        // Blocklist: catches messages queued before the recipient opted out.
        if (optedOut.has(msg.recipient_phone) || optedOut.has(toE164(msg.recipient_phone))) {
          await supabase
            .from('scheduled_messages')
            .update({ status: 'cancelled', error: 'recipient opted out (STOP)' })
            .eq('id', msg.id);
          blocked++;
          continue;
        }

        // Quiet hours: defer to the next allowed window, keep status
        // `scheduled` so a later run picks it up.
        const tz = businessTz(msg.user_id);
        if (isQuietHours(tz)) {
          await supabase
            .from('scheduled_messages')
            .update({ scheduled_for: nextAllowedSendTime(tz) })
            .eq('id', msg.id);
          deferred++;
          continue;
        }

        const result = await sendTwilioSms(
          msg.recipient_phone,
          msg.message_body,
          await resolveTwilioFromNumber(supabase, msg.user_id),
        );

        if ('sid' in result) {
          // Success
          await markSent(supabase, msg, {
            twilio_sid: result.sid,
            tokens_deducted: TOKEN_COSTS.sms_sent,
          });

          // Deduct tokens
          try {
            await deductTokens(
              msg.user_id,
              TOKEN_COSTS.sms_sent,
              'sms_sent',
              `${msg.type === 'reminder' ? 'Reminder' : 'Review request'} SMS to ${msg.recipient_phone}`,
              { scheduled_message_id: msg.id, twilio_sid: result.sid, type: msg.type },
              supabase
            );
          } catch (tokenErr) {
            console.error('[message-dispatcher] Token deduction failed (non-blocking):', tokenErr);
          }

          sent++;
        } else {
          // Failure
          await supabase
            .from('scheduled_messages')
            .update({
              status: 'failed',
              error: result.error,
            })
            .eq('id', msg.id);

          await notifyError('message-dispatcher: SMS send failed', result.error, {
            messageId: msg.id,
            recipient: msg.recipient_phone,
            messageType: msg.type,
            userId: msg.user_id,
          });

          failed++;
        }
      } else if (msg.channel === 'email' && msg.recipient_email) {
        // Send email via Brevo API
        const brevoApiKey = process.env.BREVO_API_KEY;
        if (!brevoApiKey) {
          await supabase
            .from('scheduled_messages')
            .update({ status: 'failed', error: 'Brevo API key not configured' })
            .eq('id', msg.id);
          failed++;
          continue;
        }

        const emailBody = {
          sender: {
            name: process.env.BREVO_FROM_NAME || 'Boltcall',
            email: process.env.BREVO_FROM_EMAIL || 'noamj@boltcall.org',
          },
          to: [{ email: msg.recipient_email }],
          subject: msg.subject || (msg.type === 'reminder' ? 'Appointment Reminder' : 'We\'d love your feedback'),
          htmlContent: `<p>${(msg.message_body || '').replace(/\n/g, '<br/>')}</p>`,
        };

        const emailResponse = await fetch('https://api.brevo.com/v3/smtp/email', {
          method: 'POST',
          headers: {
            'api-key': brevoApiKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(emailBody),
        });

        const emailData = await emailResponse.json();

        if (emailResponse.ok) {
          await markSent(supabase, msg, {
            tokens_deducted: TOKEN_COSTS.email_sent,
          });

          try {
            await deductTokens(
              msg.user_id,
              TOKEN_COSTS.email_sent,
              'email_sent',
              `${msg.type === 'reminder' ? 'Reminder' : 'Review request'} email to ${msg.recipient_email}`,
              { scheduled_message_id: msg.id, type: msg.type },
              supabase
            );
          } catch (tokenErr) {
            console.error('[message-dispatcher] Token deduction failed (non-blocking):', tokenErr);
          }

          sent++;
        } else {
          const errorMsg = emailData.message || `Brevo API error: ${emailResponse.status}`;
          await supabase
            .from('scheduled_messages')
            .update({ status: 'failed', error: errorMsg })
            .eq('id', msg.id);

          await notifyError('message-dispatcher: Email send failed', errorMsg, {
            messageId: msg.id,
            recipient: msg.recipient_email,
            messageType: msg.type,
          });

          failed++;
        }
      } else if (msg.channel === 'call' && msg.recipient_phone) {
        // Trigger a Retell AI call retry
        const retellApiKey = process.env.RETELL_API_KEY;
        const agentId = msg.metadata?.agent_id;
        const fromNumber = msg.metadata?.from_number;

        if (!retellApiKey || !agentId || !fromNumber) {
          const missingField = !retellApiKey ? 'RETELL_API_KEY' : !agentId ? 'agent_id' : 'from_number';
          await supabase
            .from('scheduled_messages')
            .update({ status: 'failed', error: `Call retry missing config: ${missingField}` })
            .eq('id', msg.id);
          await notifyError('message-dispatcher: Call retry config missing', missingField, {
            messageId: msg.id,
            userId: msg.user_id,
          });
          failed++;
          continue;
        }

        // Same TCPA window as SMS: automated calls only 08:00–21:00 local.
        const tz = businessTz(msg.user_id);
        if (isQuietHours(tz)) {
          await supabase
            .from('scheduled_messages')
            .update({ scheduled_for: nextAllowedSendTime(tz) })
            .eq('id', msg.id);
          deferred++;
          continue;
        }

        try {
          const retell = new Retell({ apiKey: retellApiKey });
          const callResp = await retell.call.createPhoneCall({
            from_number: fromNumber,
            to_number: msg.recipient_phone,
            agent_id: agentId,
            metadata: {
              // Deferred first-touch calls keep their lead source + lead_id so
              // retell-webhook links the lead and runs no-answer follow-up.
              source: msg.metadata?.source || 'followup_sequence',
              lead_id: msg.metadata?.lead_id,
              scheduled_message_id: msg.id,
              user_id: msg.user_id,
            },
          } as unknown as Parameters<typeof retell.call.createPhoneCall>[0]);

          await markSent(supabase, msg, {
            metadata: { ...msg.metadata, retell_call_id: callResp.call_id },
            tokens_deducted: TOKEN_COSTS.outbound_call,
          });

          try {
            await deductTokens(
              msg.user_id,
              TOKEN_COSTS.outbound_call,
              'outbound_call',
              `Follow-up call retry to ${msg.recipient_phone}`,
              { scheduled_message_id: msg.id, retell_call_id: callResp.call_id },
              supabase
            );
          } catch (tokenErr) {
            console.error('[message-dispatcher] Token deduction failed (non-blocking):', tokenErr);
          }

          sent++;
        } catch (callErr: any) {
          const errMsg = callErr?.message || 'Retell call creation failed';
          await supabase
            .from('scheduled_messages')
            .update({ status: 'failed', error: errMsg })
            .eq('id', msg.id);
          await notifyError('message-dispatcher: Call retry failed', errMsg, {
            messageId: msg.id,
            recipient: msg.recipient_phone,
            userId: msg.user_id,
          });
          failed++;
        }
      } else {
        // Unknown channel or missing recipient
        await supabase
          .from('scheduled_messages')
          .update({
            status: 'failed',
            error: !msg.recipient_phone && !msg.recipient_email
              ? 'No recipient contact info'
              : `Unsupported channel: ${msg.channel}`,
          })
          .eq('id', msg.id);

        failed++;
      }
    }

    console.log(`[message-dispatcher] Processed: ${messages.length}, Sent: ${sent}, Failed: ${failed}, Deferred: ${deferred}, Blocked: ${blocked}, Held: ${held}`);

    return {
      statusCode: 200,
      body: JSON.stringify({ processed: messages.length, sent, failed, deferred, blocked, held }),
    };
  } catch (err: any) {
    console.error('[message-dispatcher] Error:', err);
    await notifyError('message-dispatcher: Unhandled exception', err);
    return {
      statusCode: 500,
      body: JSON.stringify({ error: 'Message dispatch failed. Our team has been notified.' }),
    };
  }
};

export const testHandler = handler;
export default withLegacyHandler(handler);
