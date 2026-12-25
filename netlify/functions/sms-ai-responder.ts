import { Handler } from '@netlify/functions';
import { getServiceSupabase, deductTokens, TOKEN_COSTS } from './_shared/token-utils';
import { alertOwner, notifyError, notifyInfo } from './_shared/notify';
import { isWithinBusinessHours } from './_shared/business-hours';
import { chatCompletion } from './_shared/azure-ai';
import { buildAgentContext } from './_shared/agent-context';
import { sendAcsSms } from './_shared/acs-sdk';
import { getOptedOut, OPTED_OUT_ERROR } from './_shared/sms-optout';
import { requireInternalOrMatchingUser } from './_shared/user-auth';
import { withLegacyHandler } from './_shared/runtime-compat';
import { appendChatMessage } from './_shared/chats-sync';
import { ensureWorkspaceForUser } from './_shared/setup-workspace';
import { getCalcomEventType, getCalcomSlots } from './_shared/calcom-v2';

/**
 * SMS AI Responder — Generates AI-powered responses for inbound SMS.
 *
 * AI:  Azure OpenAI (falls back to Anthropic if Azure not configured)
 * SMS: Azure Communication Services (falls back to Twilio if ACS not configured)
 *
 * POST /.netlify/functions/sms-ai-responder
 * { messageId, userId, action?: 'generate'|'regenerate'|'approve'|'reject' }
 */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json',
};

const SMS_AI_TOKEN_COST = 8;

const handler: Handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers: CORS_HEADERS, body: '' };
  }
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers: CORS_HEADERS, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  let body: any;
  try {
    body = JSON.parse(event.body || '{}');
  } catch {
    return { statusCode: 400, headers: CORS_HEADERS, body: JSON.stringify({ error: 'Invalid JSON' }) };
  }

  const { messageId, userId, action = 'generate' } = body;
  if (!messageId || !userId) {
    return { statusCode: 400, headers: CORS_HEADERS, body: JSON.stringify({ error: 'messageId and userId required' }) };
  }

  const auth = await requireInternalOrMatchingUser(event, userId, CORS_HEADERS);
  if (!auth.ok) return auth.response;

  const supabase = getServiceSupabase();

  try {
    if (action === 'approve') return await handleApprove(supabase, messageId, userId);
    if (action === 'reject') {
      await supabase.from('sms_conversations').update({ ai_draft_status: 'rejected' }).eq('id', messageId).eq('user_id', userId);
      return { statusCode: 200, headers: CORS_HEADERS, body: JSON.stringify({ success: true, status: 'rejected' }) };
    }

    const { data: message, error: msgErr } = await supabase
      .from('sms_conversations').select('*').eq('id', messageId).eq('user_id', userId).single();
    if (msgErr || !message) {
      return { statusCode: 404, headers: CORS_HEADERS, body: JSON.stringify({ error: 'Message not found' }) };
    }
    if (action !== 'regenerate' && message.ai_draft_status) {
      return { statusCode: 200, headers: CORS_HEADERS, body: JSON.stringify({ message: 'Draft already exists', status: message.ai_draft_status }) };
    }

    // Nobody answered this text: the owner has to. Regenerate is the owner clicking, so they already know.
    const alertUnanswered = async (why: string) => {
      if (action === 'regenerate') return;
      const sent = await alertOwner(supabase, userId, `Text from ${message.from_number} was not answered`, [
        why,
        `From: ${message.from_number}`,
        `Message: ${message.body}`,
        'Please reply yourself: https://boltcall.org/dashboard/sms',
      ], { urgent: true });
      if (!sent) await notifyError('sms-ai-responder: unanswered text, owner alert not sent', why, { messageId, userId });
    };

    const threadId = buildThreadId(message.from_number, message.to_number);
    if (!message.thread_id) {
      await supabase.from('sms_conversations').update({ thread_id: threadId }).eq('id', messageId).eq('user_id', userId);
    }

    const { data: newestFirst } = await supabase
      .from('sms_conversations')
      .select('direction, from_number, body, created_at, qualification')
      .eq('thread_id', threadId).eq('user_id', userId).order('created_at', { ascending: false }).limit(20);
    // Newest 20, read oldest to newest: a long thread must not hide the latest message.
    const history = (newestFirst || []).reverse();

    const { data: settings } = await supabase.from('sms_settings').select('*').eq('user_id', userId).maybeSingle();
    // Speed-to-lead: with no saved settings the agent answers instantly (not draft mode).
    const smsSettings = settings || {
      auto_reply_enabled: true, response_tone: 'professional', qualification_enabled: true,
      booking_enabled: true, business_hours_only: false, max_ai_messages_per_conversation: 10,
    };

    const aiMessageCount = (history || []).filter(h => h.direction === 'outbound' && h.qualification).length;
    if (aiMessageCount >= smsSettings.max_ai_messages_per_conversation) {
      await alertUnanswered('Boltcall reached your limit of automatic replies for this conversation, so it did not answer.');
      return { statusCode: 200, headers: CORS_HEADERS, body: JSON.stringify({ message: 'Max AI messages reached', skipped: true }) };
    }

    const { data: businessProfile } = await supabase
      .from('business_profiles')
      .select('business_name, website_url, main_category, service_areas, opening_hours, languages')
      .eq('user_id', userId).maybeSingle();

    let leadId = message.lead_id;
    let leadContext = '';
    // Only real leads columns (prod has no name/score/tags); newest row wins
    // so a repeat texter with several leads still matches.
    const { data: existingLead } = await supabase
      .from('leads').select('id, first_name, last_name, email, phone, source, status')
      .eq('user_id', userId).eq('phone', message.from_number)
      .order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (existingLead) {
      leadId = existingLead.id;
      const leadName = [existingLead.first_name, existingLead.last_name].filter(Boolean).join(' ');
      leadContext = `Existing lead: ${leadName || 'Unknown'} (${existingLead.email || 'no email'}), status: ${existingLead.status}`;
    }

    let availabilityContext = '';
    if (smsSettings.booking_enabled && smsSettings.calcom_event_slug) {
      availabilityContext = await getCalcomAvailability(smsSettings.calcom_event_slug, userId, smsSettings.business_timezone || 'UTC');
    }

    const biz = businessProfile;
    const bizContext = biz
      ? `Business: ${biz.business_name || 'Unknown'}\nCategory: ${biz.main_category || 'General'}\nWebsite: ${biz.website_url || 'N/A'}\nHours: ${biz.opening_hours || 'Not specified'}\nService areas: ${Array.isArray(biz.service_areas) ? biz.service_areas.join(', ') : biz.service_areas || 'Not specified'}`
      : 'Business profile not configured.';

    const conversationText = (history || [])
      .map(h => `[${h.direction === 'inbound' ? 'CUSTOMER' : 'BUSINESS'}] ${h.body}`)
      .join('\n');

    // Pull the user's primary agent + KB so SMS replies share the same
    // knowledge AND the same master system_prompt as the Retell voice agent.
    // Tier-2 search is keyed on the latest inbound message body.
    const agentCtx = await buildAgentContext(userId, message.body);

    // Prefer the agent's canonical system_prompt (mirrored from Retell) when
    // available — that's how voice currently behaves, so text matches voice.
    // Falls back to the legacy "AI SMS assistant" preamble if no agent prompt
    // has been synced yet (new accounts, agents without Retell wiring).
    const basePrompt = agentCtx.systemPrompt
      ? `${agentCtx.systemPrompt}\n\n--- CHANNEL: SMS ---\nThis conversation is happening over SMS, not voice. Apply your usual identity and knowledge but follow the SMS response rules below.`
      : `You are an AI SMS assistant for a local business. You handle inbound text messages: answering questions, qualifying leads, and booking appointments.`;

    const openNow = isWithinBusinessHours(smsSettings);
    const isFirstReply = !(history || []).some(h => h.direction === 'outbound');
    const greeting = isFirstReply ? (smsSettings.greeting_template || '').trim() : '';

    const systemPrompt = `${basePrompt}

${bizContext}
${leadContext ? `\n${leadContext}` : ''}
${availabilityContext ? `\nAvailable appointment slots:\n${availabilityContext}` : ''}
${agentCtx.kbPromptBlock ? `\n${agentCtx.kbPromptBlock}` : ''}
${agentCtx.kbSearchBlock ? `\n${agentCtx.kbSearchBlock}` : ''}

RESPONSE RULES:
- Tone: ${smsSettings.response_tone}
- Keep responses SHORT — this is SMS. 1-3 sentences max.
- Be warm, helpful, and direct. Sign as the business.
- Never deny being an AI. If asked whether they are talking to a person or a bot, say you are the business's AI assistant and a team member can follow up.
- No markdown. Plain SMS text only.
${greeting ? `- This is your first reply in this conversation. Open it with this greeting, adapted naturally: "${greeting}"
` : ''}${openNow ? '' : `- The office is closed right now (hours ${smsSettings.business_hours_start || '09:00'}-${smsSettings.business_hours_end || '18:00'} ${smsSettings.business_timezone || 'UTC'}). Say so, take their name and what they need, and say the team follows up when it opens.
`}${smsSettings.booking_enabled ? '- If the customer wants to book, suggest available times from the slots provided.' : '- Do NOT offer to book appointments.'}
- Mark "urgent": true only when it cannot wait for a normal callback: an emergency, an arrest or someone in custody, a court date or deadline within 48 hours, or a safety risk. Otherwise false.

RESPOND IN THIS EXACT JSON FORMAT:
{
  "reply": "Your SMS response text here",
  "qualification": {
    "intent": "booking|inquiry|complaint|followup|spam|other",
    "score": 0-100,
    "reason": "Brief reason for score",
    "suggested_action": "book|respond|escalate|ignore",
    "urgent": true/false,
    "urgent_reason": "one line why, or null"
  }${smsSettings.booking_enabled ? `,
  "booking": {
    "wants_to_book": true/false,
    "suggested_slot": "ISO datetime if applicable, or null",
    "service_requested": "what they want to book for, or null"
  }` : ''}
}`;

    const userPrompt = `SMS conversation so far:\n${conversationText}\n\nGenerate a reply to the latest customer message and qualify the lead.`;

    let rawResponse: string;
    try {
      rawResponse = await chatCompletion(systemPrompt, userPrompt, { maxTokens: 512 });
    } catch (aiErr: any) {
      console.error('[sms-ai-responder] AI error:', aiErr.message);
      await alertUnanswered('Boltcall could not write a reply, so nothing was sent.');
      return { statusCode: 500, headers: CORS_HEADERS, body: JSON.stringify({ error: 'AI generation failed' }) };
    }

    let parsed: any;
    try {
      const jsonMatch = rawResponse.match(/\{[\s\S]*\}/);
      parsed = JSON.parse(jsonMatch ? jsonMatch[0] : rawResponse);
    } catch {
      parsed = {
        reply: rawResponse.replace(/```[\s\S]*?```/g, '').trim(),
        qualification: { intent: 'other', score: 50, reason: 'Could not parse AI response', suggested_action: 'respond' },
      };
    }

    // Owner's fixed closed-hours text wins over the AI's wording; qualification still runs.
    const replyText = (!openNow && smsSettings.out_of_hours_message?.trim()) || parsed.reply || '';
    const qualification = parsed.qualification || { intent: 'other', score: 50, reason: 'Unknown', suggested_action: 'respond' };
    const booking = parsed.booking || null;

    const draftStatus = smsSettings.auto_reply_enabled ? 'auto_sent' : 'pending';
    await supabase.from('sms_conversations')
      .update({ ai_draft: replyText, ai_draft_status: draftStatus, qualification, thread_id: threadId, lead_id: leadId })
      .eq('id', messageId)
      .eq('user_id', userId);

    // Unconditional creation on first inbound contact — was previously gated on
    // qualification.score >= 30, which dropped low-score leads from the funnel
    // entirely and starved Task 7's lead-scoring signal of clean coverage.
    if (!existingLead) {
      const { data: newLead, error: leadErr } = await supabase.from('leads').insert({
        user_id: userId, workspace_id: message.workspace_id || null, phone: message.from_number, source: 'sms',
        status: qualification.intent === 'booking' ? 'hot' : 'new',
        raw_data: { sms_message_id: messageId, qualification },
      }).select('id').single();
      if (leadErr) console.error('[sms-ai-responder] Lead insert failed:', leadErr);
      if (newLead) {
        leadId = newLead.id;
        await supabase.from('sms_conversations').update({ lead_id: leadId }).eq('id', messageId).eq('user_id', userId);
      }
    } else if (qualification.intent === 'booking' && existingLead.status !== 'hot') {
      await supabase.from('leads').update({ status: 'hot' }).eq('id', existingLead.id);
    }

    // Urgent text -> email the firm owner now. Once per message: regenerate never re-alerts.
    if (qualification.urgent === true && action !== 'regenerate') {
      const sent = await alertOwner(supabase, userId, `URGENT text: ${message.from_number} needs a reply now`, [
        'Your AI text agent flagged this message as urgent.',
        `From: ${message.from_number}`,
        `Message: ${message.body}`,
        `Why: ${qualification.urgent_reason || qualification.reason || 'not given'}`,
        smsSettings.auto_reply_enabled ? `Agent replied: ${replyText}` : `Draft reply waiting for your approval: ${replyText}`,
      ], { urgent: true });
      if (!sent) await notifyError('sms-ai-responder: urgent owner alert not sent', 'alertOwner returned false', { messageId, userId });
    }

    if (smsSettings.auto_reply_enabled && replyText) {
      const sendResult = await sendSms(message.to_number, message.from_number, replyText);
      if (sendResult.success) {
        await supabase.from('sms_conversations').insert({
          user_id: userId, workspace_id: message.workspace_id, direction: 'outbound',
          from_number: message.to_number, to_number: message.from_number,
          body: replyText, twilio_sid: sendResult.messageId,
          status: 'sent', thread_id: threadId, lead_id: leadId, qualification,
        });
        await supabase.from('sms_conversations')
          .update({ ai_responded_at: new Date().toISOString(), ai_draft_status: 'auto_sent' })
          .eq('id', messageId)
          .eq('user_id', userId);
        await deductTokens(userId, SMS_AI_TOKEN_COST + TOKEN_COSTS.sms_sent, 'sms_sent', `AI SMS reply to ${message.from_number}`, { message_id: messageId, thread_id: threadId });
        await notifyInfo(`📱 *SMS Auto\\-Reply Sent*\nTo: ${message.from_number}\nIntent: ${qualification.intent} (${qualification.score}/100)\nReply: ${replyText.slice(0, 100)}`);
        try {
          const workspace = await ensureWorkspaceForUser<{ id: string }>(userId, 'id');
          await appendChatMessage(supabase, {
            userId,
            workspaceId: workspace?.id || null,
            sessionId: threadId,
            source: 'phone',
            leadId,
            primaryPhone: message.from_number,
            sender: 'agent',
            content: replyText,
          });
        } catch (chatSyncErr) {
          console.error('[sms-ai-responder] chats dual-write failed:', chatSyncErr);
        }
      } else {
        console.error('[sms-ai-responder] Failed to send SMS:', sendResult.error);
        await supabase.from('sms_conversations').update({ ai_draft_status: 'pending' }).eq('id', messageId).eq('user_id', userId);
        await alertUnanswered(`Boltcall wrote a reply, but it could not be sent. The draft: ${replyText}`);
      }
    } else {
      await deductTokens(userId, SMS_AI_TOKEN_COST, 'sms_sent', `AI SMS draft for ${message.from_number}`, { message_id: messageId, thread_id: threadId });
      // The urgent alert above already carries the draft.
      if (qualification.urgent !== true && qualification.intent !== 'spam' && action !== 'regenerate') {
        await alertOwner(supabase, userId, `Text from ${message.from_number} is waiting for your approval`, [
          `Message: ${message.body}`,
          `Draft reply: ${replyText || 'none, please write one'}`,
          'Nothing is sent until you approve it: https://boltcall.org/dashboard/sms',
        ]);
      }
      if (qualification.intent === 'booking' || qualification.score >= 70) {
        await notifyInfo(`📱 *Hot SMS Lead \\- Draft Ready*\nFrom: ${message.from_number}\nIntent: ${qualification.intent} (${qualification.score}/100)\nMessage: ${message.body.slice(0, 100)}\nDraft: ${replyText.slice(0, 100)}`);
      }
    }

    if (booking?.wants_to_book && smsSettings.booking_enabled && smsSettings.calcom_event_slug && booking.suggested_slot) {
      await supabase.from('sms_conversations')
        .update({ qualification: { ...qualification, booking_intent: true, suggested_slot: booking.suggested_slot, service_requested: booking.service_requested } })
        .eq('id', messageId)
        .eq('user_id', userId);
    }

    return {
      statusCode: 200,
      headers: CORS_HEADERS,
      body: JSON.stringify({ success: true, draftStatus, reply: replyText, qualification, booking: booking || null, messageId, threadId }),
    };
  } catch (error) {
    console.error('[sms-ai-responder] Error:', error);
    await notifyError('sms-ai-responder', error as Error, { messageId, userId });
    return { statusCode: 500, headers: CORS_HEADERS, body: JSON.stringify({ error: 'Internal server error' }) };
  }
};

async function handleApprove(supabase: any, messageId: string, userId: string) {
  const { data: msg } = await supabase.from('sms_conversations').select('*').eq('id', messageId).eq('user_id', userId).single();
  if (!msg || !msg.ai_draft) {
    return { statusCode: 400, headers: CORS_HEADERS, body: JSON.stringify({ error: 'No draft to approve' }) };
  }
  const sendResult = await sendSms(msg.to_number, msg.from_number, msg.ai_draft);
  if (!sendResult.success) {
    const optedOut = sendResult.error === OPTED_OUT_ERROR;
    return { statusCode: optedOut ? 409 : 500, headers: CORS_HEADERS, body: JSON.stringify({ error: optedOut ? OPTED_OUT_ERROR : 'Failed to send SMS' }) };
  }
  const threadId = msg.thread_id || buildThreadId(msg.from_number, msg.to_number);
  await supabase.from('sms_conversations').insert({
    user_id: userId, workspace_id: msg.workspace_id, direction: 'outbound',
    from_number: msg.to_number, to_number: msg.from_number,
    body: msg.ai_draft, twilio_sid: sendResult.messageId,
    status: 'sent', thread_id: threadId, lead_id: msg.lead_id,
  });
  await supabase.from('sms_conversations')
    .update({ ai_draft_status: 'approved', ai_responded_at: new Date().toISOString() })
    .eq('id', messageId)
    .eq('user_id', userId);
  await deductTokens(userId, TOKEN_COSTS.sms_sent, 'sms_sent', `Approved SMS to ${msg.from_number}`, { message_id: messageId });
  return { statusCode: 200, headers: CORS_HEADERS, body: JSON.stringify({ success: true, status: 'approved', sid: sendResult.messageId }) };
}

// ACS primary, Twilio fallback
async function sendSms(from: string, to: string, message: string): Promise<{ success: boolean; messageId?: string; error?: string }> {
  // A draft can be approved long after the person replied STOP.
  try {
    if ((await getOptedOut(getServiceSupabase(), [to])).size) return { success: false, error: OPTED_OUT_ERROR };
  } catch (err) {
    return { success: false, error: (err as Error).message };
  }
  if (process.env.ACS_CONNECTION_STRING) return sendAcsSms(from, to, message);
  return sendTwilioSms(from, to, message);
}

async function sendTwilioSms(from: string, to: string, message: string): Promise<{ success: boolean; messageId?: string; error?: string }> {
  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  if (!accountSid || !authToken) return { success: false, error: 'No SMS provider configured' };
  try {
    const auth = Buffer.from(`${accountSid}:${authToken}`).toString('base64');
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`, {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ From: from, To: to, Body: message }).toString(),
    });
    const data = await res.json();
    if (!res.ok) return { success: false, error: data.message || `Twilio error: ${res.status}` };
    return { success: true, messageId: data.sid };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

function buildThreadId(phone1: string, phone2: string): string {
  return [phone1, phone2].sort().join('_');
}

export async function getCalcomAvailability(eventSlug: string, userId: string, timeZone: string): Promise<string> {
  try {
    const db = getServiceSupabase();
    const { data: integration } = await db.from('user_integrations').select('api_key').eq('user_id', userId).eq('provider', 'calcom').eq('is_connected', true).maybeSingle();
    const { data: features } = await db.from('business_features').select('reminders_config').eq('user_id', userId).maybeSingle();
    const config = features?.reminders_config || {};
    const calcomApiKey = integration?.api_key || (config.cal_connected ? config.cal_api_key : '') || process.env.CALCOM_API_KEY || process.env.CAL_API_KEY;
    if (!calcomApiKey) return '';
    const now = new Date();
    const endDate = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    const event = await getCalcomEventType(calcomApiKey, eventSlug);
    if (!event) return '';
    const slots = await getCalcomSlots(calcomApiKey, event.id, now.toISOString(), endDate.toISOString(), timeZone);
    const slotLines: string[] = [];
    for (const [date, times] of Object.entries(slots)) {
      if (Array.isArray(times) && times.length > 0) {
        const timeStrs = times.slice(0, 4).map((t: any) => `${new Date(t.start).toLocaleTimeString('en-US', { timeZone, hour: 'numeric', minute: '2-digit' })} (${timeZone}; exact start: ${t.start})`);
        slotLines.push(`${date}: ${timeStrs.join(', ')}`);
      }
    }
    return slotLines.length > 0 ? slotLines.slice(0, 5).join('\n') : 'No available slots in the next 7 days.';
  } catch {
    return '';
  }
}

export const testHandler = handler;
export default withLegacyHandler(handler, { strictCors: true });
