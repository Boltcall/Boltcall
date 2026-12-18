import { Handler } from '@netlify/functions';
import Retell from 'retell-sdk';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { requireAuth, getUserAgentIds, userOwnsAgent } from './_shared/require-auth';
import { withLegacyHandler } from './_shared/runtime-compat';
import { listRetellVoiceAgents } from './_shared/retell-call-list';
import { hasSharedSecret } from './_shared/user-auth';
import { findWorkspaceForUser } from './_shared/setup-workspace';
import { toE164 } from './_shared/twilio-from-number';
import VALUE_ANALYSIS_FIELDS from './_shared/value-analysis-fields.json';

function getSupabaseAdmin(): SupabaseClient {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) {
    throw new Error('SUPABASE_URL/SUPABASE_SERVICE_KEY not configured');
  }
  return createClient(url, key);
}

function getInternalSecretHeaders(): Record<string, string> {
  const secret = process.env.INTERNAL_API_SECRET || process.env.INTERNAL_WEBHOOK_SECRET || process.env.CRON_SECRET;
  return secret ? { 'x-internal-secret': secret } : {};
}

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Content-Type': 'application/json',
};

// Legacy fallback prompt — used only when no prompt_config is provided.
// Fails closed: the AI + recording disclosure is always on. The old ISO-2
// allow-list let free-text countries ('United States', 'USA') skip it.
// ponytail: no country is exempt; add an explicit exemption set here only
// when counsel names one — never go back to an allow-list.
export function buildAgentPrompt(businessName: string): string {
  const basePrompt = `You are a friendly, professional AI receptionist for ${businessName}. Help callers with scheduling, answering questions, and providing information about the business. Be concise and helpful.`;
  return `IMPORTANT: At the very beginning of every call, you MUST introduce yourself by saying: "Hi, thank you for calling ${businessName}. This call may be recorded, and just so you know, I'm an AI assistant here to help you." Then proceed naturally with the conversation.\n\n${basePrompt}`;
}


// The custom-LLM websocket bridge has no tool calling (no booking, transfer,
// end_call, lookup, KB, SMS) — agents only use it when explicitly opted in.
function customLlmWebsocketUrl(): string | undefined {
  return process.env.RETELL_CUSTOM_LLM_ENABLED === 'true'
    ? process.env.RETELL_LLM_WEBSOCKET_URL || undefined
    : undefined;
}

// Customers can override the agent's begin_message via body.begin_message.
// Terms of Service ties AI/recording disclosure compliance to the customer,
// but a stripped disclosure is still a Boltcall product risk — so any
// customer-supplied greeting missing an AI or recording notice gets one
// appended rather than silently accepted as-is.
function ensureDisclosure(beginMessage: string, businessName?: string): string {
  const hasAiNotice = /\bAI\b|artificial intelligence|inteligencia artificial|asistente de IA|בינה מלאכותית/i.test(beginMessage);
  const hasRecordingNotice = /record|grabad|מוקלט/i.test(beginMessage);
  if (hasAiNotice && hasRecordingNotice) return beginMessage;
  return `${beginMessage.trim()} This call may be recorded, and I'm an AI assistant here to help you${businessName ? ` at ${businessName}` : ''}.`;
}

// Generate professional prompt via internal HTTP call to the generate-agent-prompt function
async function generateProfessionalPrompt(promptConfig: any): Promise<{ prompt: string; beginMessage: string }> {
  // Use the co-located Netlify function via internal URL
  const baseUrl = process.env.URL || process.env.DEPLOY_URL || 'https://boltcall.org';
  const response = await fetch(`${baseUrl}/.netlify/functions/generate-agent-prompt`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(promptConfig),
  });

  if (!response.ok) {
    console.error('Prompt generation failed, falling back to legacy prompt');
    // Fallback: return a basic prompt so agent creation doesn't fail
    return {
      prompt: buildAgentPrompt(promptConfig.businessProfile?.businessName || 'this business'),
      beginMessage: `Hi, thank you for calling ${promptConfig.businessProfile?.businessName || 'us'}. This call may be recorded, and just so you know, I'm an AI assistant here to help you. How can I help you today?`,
    };
  }

  const data = await response.json();
  return { prompt: data.prompt, beginMessage: data.beginMessage };
}

// Match voice to user's country — always ElevenLabs
export function getDefaultVoiceForCountry(country?: string, gender: 'female' | 'male' = 'female'): string {
  void country;
  // ponytail: keep setup on a tiny known-good voice set until onboarding reads the live voice catalog
  return gender === 'male' ? '11labs-Nico' : '11labs-Grace';
}

// Default agent config — copied from agent_9a4ecdf921de328c9ba0009ff3 (Israel-Outbound)
// Applied to every new agent for consistent call quality
function getDefaultAgentConfig(language?: string) {
  const isHebrew = language?.startsWith('he');
  return {
    enable_backchannel: true,
    backchannel_words: isHebrew ? ['אהה', 'אה-אה'] : ['yeah', 'uh-huh'],
    backchannel_frequency: 0.8,
    // No background noise on a law-firm line; null also clears it on update.
    ambient_sound: null,
    response_eagerness: 1,
    interruption_sensitivity: 0.71,
    end_call_after_silence_ms: 30000,
    // 20 min: legal intake (practice area + collect list + booking) outruns 8.
    max_call_duration_ms: 1_200_000,
    begin_message_delay_ms: 1000,
    allow_user_dtmf: true,
    post_call_analysis_model: 'gpt-4o-mini',
    // Structured intake read by retell-webhook on call_analyzed (urgent = owner
    // alert). Legal wording on every vertical: elsewhere urgent stays false and
    // the legal fields come back empty, so it is harmless.
    post_call_analysis_data: [
      { type: 'boolean', name: 'urgent', description: 'true if the caller described an urgent legal matter: in custody/arrest, domestic violence or protective order, court date within 48 hours, deportation/ICE, or a deadline within days' },
      { type: 'string', name: 'urgency_reason', description: 'If urgent, the reason in one short line, for example "court date tomorrow"' },
      { type: 'string', name: 'caller_name', description: "The caller's full name" },
      { type: 'string', name: 'caller_email', description: "The caller's email address, if given" },
      { type: 'string', name: 'practice_area', description: 'The legal practice area of the matter, for example criminal defense, family law, immigration, personal injury' },
      { type: 'string', name: 'adverse_parties', description: 'names of opposing parties mentioned, for a conflict check' },
      // Value routing (retell-webhook → _shared/lead-value.ts): big jobs page the owner.
      // Shared JSON so scripts/sync-retell-value-fields.mjs backfills live agents.
      ...VALUE_ANALYSIS_FIELDS,
    ],
    // Recording/log URLs expire (24h). Classic call history re-fetches calls
    // live from Retell on every load, so it always gets a fresh signed URL.
    opt_in_signed_url: true,
  };
}

// Build the response_engine param based on what the caller provides
function buildResponseEngine(body: any) {
  // If caller provides an llm_id, use Retell LLM engine
  if (body.llm_id) {
    return {
      type: 'retell-llm' as const,
      llm_id: body.llm_id,
    };
  }
  // If caller provides a custom LLM websocket URL, use custom LLM engine
  if (body.llm_websocket_url) {
    return {
      type: 'custom-llm' as const,
      llm_websocket_url: body.llm_websocket_url,
    };
  }
  // Opt-in only: Azure custom LLM brain (no tool calling)
  const wsUrl = customLlmWebsocketUrl();
  if (wsUrl) {
    return { type: 'custom-llm' as const, llm_websocket_url: wsUrl };
  }
  return null;
}

async function userOwnsLlm(client: Retell, userId: string, llmId: string): Promise<boolean> {
  const ownedAgentIds = await getUserAgentIds(userId);
  const agentsForUser = await Promise.all(
    ownedAgentIds.map((id) => client.agent.retrieve(id).catch(() => null)),
  );
  return agentsForUser.some((agent: any) => agent?.response_engine?.llm_id === llmId);
}

async function userOwnsKnowledgeBase(client: Retell, userId: string, knowledgeBaseId: string): Promise<boolean> {
  const ownedAgentIds = await getUserAgentIds(userId);
  const agentsForUser = await Promise.all(
    ownedAgentIds.map((id) => client.agent.retrieve(id).catch(() => null)),
  );

  for (const agent of agentsForUser) {
    const engine = (agent as any)?.response_engine;
    if (Array.isArray(engine?.knowledge_base_ids) && engine.knowledge_base_ids.includes(knowledgeBaseId)) {
      return true;
    }

    if (engine?.llm_id) {
      const llm = await client.llm.retrieve(engine.llm_id).catch(() => null);
      if (Array.isArray((llm as any)?.knowledge_base_ids) && (llm as any).knowledge_base_ids.includes(knowledgeBaseId)) {
        return true;
      }
    }
  }

  return false;
}

async function userOwnsAllKnowledgeBases(client: Retell, userId: string, knowledgeBaseIds: unknown): Promise<boolean> {
  if (!Array.isArray(knowledgeBaseIds)) return false;
  for (const id of knowledgeBaseIds) {
    if (typeof id !== 'string' || !(await userOwnsKnowledgeBase(client, userId, id))) {
      return false;
    }
  }
  return true;
}

async function isPlatformRetellAdmin(
  event: Parameters<Handler>[0],
  supabase: SupabaseClient,
): Promise<boolean> {
  const authHeader = event.headers.authorization || event.headers.Authorization;
  if (!authHeader?.startsWith('Bearer ')) return false;

  const token = authHeader.slice('Bearer '.length);
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data?.user) return false;

  const role = (data.user.app_metadata as { role?: string } | undefined)?.role;
  if (role === 'founder') return true;

  if (data.user.email) {
    const { data: adminRow, error: adminErr } = await supabase
      .from('platform_admins')
      .select('id')
      .eq('email', data.user.email)
      .maybeSingle();
    if (adminErr) throw adminErr;
    return Boolean(adminRow);
  }

  return false;
}

async function validateOwnedSetupReferences(
  supabase: SupabaseClient,
  userId: string,
  body: any,
): Promise<{ ok: true } | { ok: false; statusCode: number; error: string }> {
  if (body.business_profile_id) {
    const { data, error } = await supabase
      .from('business_profiles')
      .select('id')
      .eq('id', body.business_profile_id)
      .eq('user_id', userId)
      .maybeSingle();

    if (error) throw error;
    if (!data) {
      return {
        ok: false,
        statusCode: 403,
        error: 'business_profile_id does not belong to the authenticated user',
      };
    }
  }

  if (body.kb_folder_id) {
    const { data, error } = await supabase
      .from('kb_folders')
      .select('id')
      .eq('id', body.kb_folder_id)
      .eq('user_id', userId)
      .maybeSingle();

    if (error) throw error;
    if (!data) {
      return {
        ok: false,
        statusCode: 403,
        error: 'kb_folder_id does not belong to the authenticated user',
      };
    }
  }

  return { ok: true };
}

export interface TransferRule {
  condition_type: 'keyword' | 'default';
  condition_value: string | null;
  destination_number: string;
  priority: number;
}

// Picks the transfer_call tool's destination shape. Single destination (a
// bare transferNumber, or exactly one rule) stays `predefined` — no reason to
// pay for LLM inference to pick between one option. Two or more rules switch
// to `inferred` so Retell's own model routes off what the caller actually
// says, built from the rules' condition_value as routing guidance.
function buildTransferDestination(
  rules: TransferRule[],
  fallbackNumber?: string,
): { type: 'predefined'; number: string } | { type: 'inferred'; prompt: string } | null {
  if (rules.length >= 2) {
    const sorted = [...rules].sort((a, b) => a.priority - b.priority);
    const lines = sorted.map((r) =>
      r.condition_type === 'default' || !r.condition_value
        ? `- No specific match / general request to speak to a person: transfer to ${toE164(r.destination_number)}`
        : `- If the caller mentions "${r.condition_value}": transfer to ${toE164(r.destination_number)}`
    ).join('\n');
    return {
      type: 'inferred',
      prompt: `Pick the transfer destination phone number based on what the caller says, using these routing rules in priority order:\n${lines}\nIf nothing matches and no default rule is listed above, do not transfer — tell the caller you'll have someone call them back.`,
    };
  }
  if (rules.length === 1) {
    return { type: 'predefined', number: toE164(rules[0].destination_number) };
  }
  // Retell only accepts E.164; firms type "(415) 555-0142".
  if (fallbackNumber && toE164(fallbackNumber)) {
    return { type: 'predefined', number: toE164(fallbackNumber) };
  }
  return null;
}

// Build general_tools array for LLM creation/update
// Includes: lookup_caller, transfer_call, end_call, check_availability, book_appointment, cancel_appointment, reschedule_appointment, send_sms, search_knowledge_base
function buildGeneralTools(options: {
  transferNumber?: string;
  transferRules?: TransferRule[];
  baseUrl: string;
}): any[] {
  const { transferNumber, transferRules, baseUrl } = options;
  const toolsWebhookUrl = `${baseUrl}/.netlify/functions/agent-tools`;

  const tools: any[] = [
    // Custom: lookup caller — MUST be first, called at the start of every inbound call
    {
      type: 'custom',
      name: 'lookup_caller',
      description: 'Look up the caller in the customer database using their phone number. IMPORTANT: Call this tool at the very start of every inbound call before greeting the caller, using the caller phone number from the call metadata.',
      speak_after_execution: false,
      speak_during_execution: false,
      url: toolsWebhookUrl,
      parameters: {
        type: 'object' as const,
        properties: {
          phone_number: { type: 'string', description: 'The caller phone number in E.164 format' },
        },
        required: ['phone_number'],
      },
      timeout_ms: 5000,
    },
    // Built-in: end call
    {
      type: 'end_call',
      name: 'end_call',
      description: 'End the call politely. Use when the conversation is complete and the caller has no more questions.',
    },
    // Custom: check availability
    {
      type: 'custom',
      name: 'check_availability',
      description: 'Check available appointment slots for a specific date. Use when the caller wants to book an appointment and you need to find available times.',
      speak_after_execution: true,
      speak_during_execution: true,
      execution_message_description: 'Let me check what times are available for that date.',
      url: toolsWebhookUrl,
      parameters: {
        type: 'object' as const,
        properties: {
          date: { type: 'string', description: 'The date to check availability for, in YYYY-MM-DD format' },
          timezone: { type: 'string', description: 'Confirmed IANA timezone of the appointment, for example America/Chicago' },
        },
        required: ['date', 'timezone'],
      },
      timeout_ms: 15000,
    },
    // Custom: book appointment
    {
      type: 'custom',
      name: 'book_appointment',
      description: 'Book an appointment for the caller. Use after confirming the date, time, and service with the caller. Always confirm the details before booking.',
      speak_after_execution: true,
      speak_during_execution: true,
      execution_message_description: 'One moment while I book that appointment for you.',
      url: toolsWebhookUrl,
      parameters: {
        type: 'object' as const,
        properties: {
          name: { type: 'string', description: 'Caller full name' },
          email: { type: 'string', description: 'Caller email address' },
          phone: { type: 'string', description: 'Caller phone number' },
          date: { type: 'string', description: 'Appointment date in YYYY-MM-DD format' },
          time: { type: 'string', description: 'Appointment time in HH:MM 24-hour format' },
          start: { type: 'string', description: 'Exact offered calendar slot as ISO 8601 with UTC offset, for example 2026-10-20T10:00:00-05:00. Never guess an offset.' },
          timezone: { type: 'string', description: 'Confirmed IANA timezone for the appointment, for example America/Chicago. Must agree with start, date and time.' },
          service: { type: 'string', description: 'Type of service or reason for visit' },
          notes: { type: 'string', description: 'Any additional notes or special requests' },
        },
        required: ['name', 'date', 'time', 'start', 'timezone'],
      },
      timeout_ms: 20000,
    },
    // Custom: cancel appointment
    {
      type: 'custom',
      name: 'cancel_appointment',
      description: 'Cancel an existing appointment for the caller. Use when the caller wants to cancel their upcoming appointment. You need their name, phone number, or email to find the appointment. Always confirm the cancellation before executing.',
      speak_after_execution: true,
      speak_during_execution: true,
      execution_message_description: 'Let me cancel that appointment for you.',
      url: toolsWebhookUrl,
      parameters: {
        type: 'object' as const,
        properties: {
          name: { type: 'string', description: 'Caller full name to search for the appointment' },
          phone: { type: 'string', description: 'Caller phone number' },
          email: { type: 'string', description: 'Caller email address' },
          reason: { type: 'string', description: 'Reason for cancellation' },
        },
        required: [],
      },
      timeout_ms: 15000,
    },
    // Custom: reschedule appointment
    {
      type: 'custom',
      name: 'reschedule_appointment',
      description: 'Reschedule an existing appointment to a new date and time. Use when the caller wants to move their appointment. You need their name/phone/email to find it, plus the new date and time. Always check availability first, then confirm before rescheduling.',
      speak_after_execution: true,
      speak_during_execution: true,
      execution_message_description: 'Let me reschedule that appointment for you.',
      url: toolsWebhookUrl,
      parameters: {
        type: 'object' as const,
        properties: {
          name: { type: 'string', description: 'Caller full name to search for the appointment' },
          phone: { type: 'string', description: 'Caller phone number' },
          email: { type: 'string', description: 'Caller email address' },
          new_date: { type: 'string', description: 'New appointment date in YYYY-MM-DD format' },
          new_time: { type: 'string', description: 'New appointment time in HH:MM 24-hour format' },
          new_start: { type: 'string', description: 'Exact offered new calendar slot as ISO 8601 with UTC offset. Never guess an offset.' },
          timezone: { type: 'string', description: 'Confirmed IANA timezone matching new_start, new_date and new_time.' },
        },
        required: ['new_date', 'new_time', 'new_start', 'timezone'],
      },
      timeout_ms: 20000,
    },
    // Custom: send SMS
    {
      type: 'custom',
      name: 'send_sms',
      description: 'Send a text message to the caller. Use to send appointment confirmations, business address, or follow-up info. Always ask permission before sending.',
      speak_after_execution: true,
      speak_during_execution: true,
      execution_message_description: 'Let me send you a text message with that information.',
      url: toolsWebhookUrl,
      parameters: {
        type: 'object' as const,
        properties: {
          phone_number: { type: 'string', description: 'Phone number to send SMS to in E.164 format' },
          message: { type: 'string', description: 'The text message content' },
        },
        required: ['phone_number', 'message'],
      },
      timeout_ms: 10000,
    },
    // Custom: search knowledge base — for detailed/technical questions
    {
      type: 'custom',
      name: 'search_knowledge_base',
      description: 'Search the business knowledge base for detailed or technical information. Use when the caller asks a specific question that is NOT covered in your main instructions — such as product details, technical specifications, materials used, detailed procedures, or specialized services. Do NOT use for basic info like hours, services, or pricing.',
      speak_after_execution: true,
      speak_during_execution: true,
      execution_message_description: 'Let me check our records for that information.',
      url: toolsWebhookUrl,
      parameters: {
        type: 'object' as const,
        properties: {
          question: { type: 'string', description: 'The specific question or topic to search for in the knowledge base' },
        },
        required: ['question'],
      },
      timeout_ms: 10000,
    },
  ];

  // Add transfer_call tool only if a destination can be resolved.
  const transferDestination = buildTransferDestination(transferRules || [], transferNumber);
  if (transferDestination) {
    tools.unshift({
      type: 'transfer_call',
      name: 'transfer_call',
      description: 'Transfer the call to a human agent or the business owner. Use when the caller explicitly asks to speak to a person, or for urgent matters you cannot handle.',
      transfer_destination: transferDestination,
      transfer_option: {
        type: 'warm_transfer',
        show_transferee_as_caller: true,
      },
    });
  }

  return tools;
}

// Retell-native LLM config with the full tool set. Shared by create_full and
// migrate_engine so a migrated agent gets exactly what a new one gets.
function buildRetellLlmConfig(opts: {
  generalPrompt: string;
  beginMessage?: string | null;
  transferNumber?: string;
  transferRules?: TransferRule[];
}) {
  return {
    model: 'gpt-4o-mini',
    general_prompt: opts.generalPrompt,
    general_tools: buildGeneralTools({
      transferNumber: opts.transferNumber,
      transferRules: opts.transferRules,
      baseUrl: process.env.URL || process.env.DEPLOY_URL || 'https://boltcall.org',
    }),
    ...(opts.beginMessage ? { begin_message: opts.beginMessage } : {}),
  };
}

// Internal-only: move ONE agent off the custom-LLM bridge onto a retell-llm
// engine built from its stored prompt + the create_full tool set. Updated in
// place (same agent_id), so phone numbers keep routing to it. dry_run returns
// the planned config without touching Retell.
async function migrateEngine(body: any) {
  const agentId = typeof body.agent_id === 'string' ? body.agent_id : '';
  if (!agentId) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'agent_id required' }) };
  }
  const sb = getSupabaseAdmin();
  const { data: row, error } = await sb
    .from('agents')
    .select('id, system_prompt, begin_message, transfer_phone_number, business_profiles(business_name)')
    .eq('retell_agent_id', agentId)
    .maybeSingle();
  if (error) throw error;
  if (!row) {
    return { statusCode: 404, headers, body: JSON.stringify({ error: 'Agent not found in Supabase' }) };
  }
  if (!row.system_prompt) {
    return { statusCode: 409, headers, body: JSON.stringify({ error: 'Agent has no stored system_prompt to migrate' }) };
  }
  const { data: rules } = await sb
    .from('transfer_rules')
    .select('condition_type, condition_value, destination_number, priority')
    .eq('agent_id', row.id)
    .order('priority', { ascending: true });

  const businessName = (row as any).business_profiles?.business_name as string | undefined;
  const llmConfig = buildRetellLlmConfig({
    generalPrompt: row.system_prompt,
    // Most stored greetings predate the disclosure fix — add it where missing.
    beginMessage: row.begin_message ? ensureDisclosure(row.begin_message, businessName) : null,
    transferNumber: body.transfer_number || row.transfer_phone_number || undefined,
    transferRules: (rules || []) as TransferRule[],
  });
  // Only the launch-critical defaults; keep any per-agent voice/tuning edits.
  const { ambient_sound, max_call_duration_ms, opt_in_signed_url, post_call_analysis_data } = getDefaultAgentConfig();
  const agentUpdate = { ambient_sound, max_call_duration_ms, opt_in_signed_url, post_call_analysis_data };

  if (body.dry_run) {
    return { statusCode: 200, headers, body: JSON.stringify({ dry_run: true, agent_id: agentId, llm_config: llmConfig, agent_update: agentUpdate }) };
  }

  const apiKey = process.env.RETELL_API_KEY;
  if (!apiKey) {
    return { statusCode: 500, headers, body: JSON.stringify({ error: 'Retell API key not configured' }) };
  }
  const client = new Retell({ apiKey });
  const current: any = await client.agent.retrieve(agentId);
  if (current?.response_engine?.type === 'retell-llm') {
    return { statusCode: 200, headers, body: JSON.stringify({ success: true, already_migrated: true, llm_id: current.response_engine.llm_id }) };
  }
  const llm = await client.llm.create(llmConfig as any);
  try {
    await client.agent.update(agentId, {
      ...agentUpdate,
      response_engine: { type: 'retell-llm', llm_id: llm.llm_id },
    } as any);
  } catch (updateErr) {
    await client.llm.delete(llm.llm_id).catch(() => {});
    throw updateErr;
  }
  if (body.transfer_number) {
    await sb.from('agents').update({ transfer_phone_number: body.transfer_number }).eq('id', row.id);
  }
  return {
    statusCode: 200,
    headers,
    body: JSON.stringify({ success: true, agent_id: agentId, llm_id: llm.llm_id, previous_engine: current?.response_engine?.type || null }),
  };
}

const handler: Handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers, body: '' };
  }

  if (event.httpMethod === 'POST') {
    let internalBody: any = null;
    try { internalBody = JSON.parse(event.body || '{}'); } catch { /* user path reports bad JSON */ }
    if (internalBody?.action === 'migrate_engine') {
      if (!hasSharedSecret(event)) {
        return { statusCode: 401, headers, body: JSON.stringify({ error: 'Internal authorization required' }) };
      }
      try {
        return await migrateEngine(internalBody);
      } catch (err) {
        console.error('[retell-agents] migrate_engine failed:', err);
        return { statusCode: 500, headers, body: JSON.stringify({ error: 'migrate_engine failed', details: err instanceof Error ? err.message : String((err as any)?.message || err) }) };
      }
    }
  }

  // ── Auth gate — every method requires a valid Supabase JWT or bc_ API key ──
  const auth = await requireAuth(event);
  if (!auth.ok) return auth.response;
  const userId = auth.userId;
  const authHeader = event.headers.authorization || event.headers.Authorization;

  const apiKey = process.env.RETELL_API_KEY;
  if (!apiKey) {
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ error: 'Retell API key not configured' }),
    };
  }

  const client = new Retell({ apiKey });

  try {
    // GET /retell-agents — list THIS user's agents only
    // GET /retell-agents?agent_id=xxx — get single agent (only if owned by user)
    if (event.httpMethod === 'GET') {
      const agentId = event.queryStringParameters?.agent_id;
      const llmId = event.queryStringParameters?.llm_id;

      const ownedAgentIds = await getUserAgentIds(userId);

      if (llmId) {
        // Fetching an LLM exposes the system prompt — only allow if the LLM
        // belongs to one of the user's agents.
        const llm = await client.llm.retrieve(llmId);
        const agentsForUser = await Promise.all(
          ownedAgentIds.map((id) => client.agent.retrieve(id).catch(() => null)),
        );
        const ownsLlm = agentsForUser.some(
          (a: any) => a?.response_engine?.llm_id === llmId,
        );
        if (!ownsLlm) {
          return { statusCode: 404, headers, body: JSON.stringify({ error: 'Not found' }) };
        }
        return { statusCode: 200, headers, body: JSON.stringify(llm) };
      }
      if (agentId) {
        if (!ownedAgentIds.includes(agentId)) {
          return { statusCode: 404, headers, body: JSON.stringify({ error: 'Not found' }) };
        }
        const agent = await client.agent.retrieve(agentId);
        return { statusCode: 200, headers, body: JSON.stringify(agent) };
      }
      // List — return only agents owned by this user, not the org-wide list
      const allAgents = await listRetellVoiceAgents<any>(apiKey);
      const ownedSet = new Set(ownedAgentIds);
      const filtered = (allAgents || []).filter((a: any) => ownedSet.has(a.agent_id));
      return { statusCode: 200, headers, body: JSON.stringify(filtered) };
    }

    // POST /retell-agents — create agent with knowledge base
    if (event.httpMethod === 'POST') {
      const body = JSON.parse(event.body || '{}');
      if (body.transfer_number) body.transfer_number = toE164(body.transfer_number);
      const { action } = body;
      const requestedUserId = body.user_id == null ? null : String(body.user_id);
      if (requestedUserId && requestedUserId !== userId) {
        return {
          statusCode: 403,
          headers,
          body: JSON.stringify({ error: 'user_id does not match authenticated user' }),
        };
      }
      body.user_id = userId;

      if (body.llm_id && !(await userOwnsLlm(client, userId, String(body.llm_id)))) {
        return {
          statusCode: 404,
          headers,
          body: JSON.stringify({ error: 'LLM not found' }),
        };
      }

      // Create knowledge base
      if (action === 'create_kb') {
        const kb = await client.knowledgeBase.create({
          knowledge_base_name: body.knowledge_base_name,
          knowledge_base_texts: body.knowledge_base_texts,
          knowledge_base_urls: body.knowledge_base_urls || [],
        });
        return {
          statusCode: 200,
          headers,
          body: JSON.stringify({
            success: true,
            knowledge_base_id: kb.knowledge_base_id,
          }),
        };
      }

      // Create agent — auto-creates LLM if no llm_id or llm_websocket_url provided
      if (action === 'create_agent') {
        if (body.knowledge_base_ids && !(await userOwnsAllKnowledgeBases(client, userId, body.knowledge_base_ids))) {
          return {
            statusCode: 403,
            headers,
            body: JSON.stringify({ error: 'Not authorized to attach this knowledge base' }),
          };
        }

        let responseEngine = buildResponseEngine(body);

        const webhookBaseUrl = process.env.URL || process.env.DEPLOY_URL || 'https://boltcall.org';

        // Track any LLM we mint this invocation so we can roll it back if the
        // downstream agent.create throws (otherwise it's an orphaned billable
        // resource on Retell's side).
        let createAgentLlmId: string | null = null;

        // If no response engine provided, create a Retell LLM first
        if (!responseEngine) {
          const generalTools = buildGeneralTools({
            transferNumber: body.transfer_number || '',
            baseUrl: webhookBaseUrl,
          });

          const llm = await client.llm.create({
            model: 'gpt-4o-mini',
            general_prompt: body.general_prompt || buildAgentPrompt(body.agent_name || 'this business'),
            ...(body.knowledge_base_ids ? { knowledge_base_ids: body.knowledge_base_ids } : {}),
            general_tools: generalTools,
          } as any);
          createAgentLlmId = llm.llm_id;
          responseEngine = {
            type: 'retell-llm' as const,
            llm_id: llm.llm_id,
          };
        }

        let agent;
        try {
          agent = await client.agent.create({
            agent_name: body.agent_name,
            voice_id: body.voice_id || getDefaultVoiceForCountry(body.country, body.voice_gender),
            response_engine: responseEngine,
            webhook_url: `${webhookBaseUrl}/.netlify/functions/retell-webhook`,
            ...getDefaultAgentConfig(body.language),
          } as any);
        } catch (agentCreateErr) {
          if (createAgentLlmId) {
            try {
              await client.llm.delete(createAgentLlmId);
            } catch (rollbackErr) {
              console.error('[retell-agents] LLM rollback failed after agent.create error:', rollbackErr);
            }
          }
          throw agentCreateErr;
        }

        return {
          statusCode: 200,
          headers,
          body: JSON.stringify({
            success: true,
            agent_id: agent.agent_id,
            agent,
          }),
        };
      }

      // Create both KB + Agent in one call
      if (action === 'create_full') {
        const serviceSupabase = getSupabaseAdmin();
        const ownership = await validateOwnedSetupReferences(serviceSupabase, userId, body);
        if (!ownership.ok) {
          return {
            statusCode: ownership.statusCode,
            headers,
            body: JSON.stringify({ error: ownership.error }),
          };
        }

        // Guard against concurrent create_full calls for the same user
        // (double-click, two tabs) minting duplicate Retell agents/LLMs.
        // Stale locks (crashed function) self-expire after 10 min — see
        // acquire_provisioning_lock in the provisioning_locks migration.
        const { data: lockAcquired, error: lockErr } = await serviceSupabase.rpc('acquire_provisioning_lock', { p_user_id: userId });
        if (lockErr) {
          console.error('[retell-agents] Failed to acquire provisioning lock:', lockErr);
          return {
            statusCode: 500,
            headers,
            body: JSON.stringify({ error: 'Could not start agent provisioning. Please try again.' }),
          };
        }
        if (!lockAcquired) {
          return {
            statusCode: 409,
            headers,
            body: JSON.stringify({
              error: 'Agent setup is already in progress for this account. Please wait for it to finish.',
              code: 'provisioning_in_progress',
            }),
          };
        }
        // Capture the exact locked_at we just wrote so the finally can only
        // release OUR lock. Without this, a >10-minute-slow provisioning
        // run could delete the row a second call already acquired after
        // the stale-timeout kicked in, opening the door to a duplicate
        // agent from a third concurrent call.
        const { data: ownLock } = await serviceSupabase
          .from('provisioning_locks')
          .select('locked_at')
          .eq('user_id', userId)
          .maybeSingle();
        const ownLockedAt = ownLock?.locked_at || null;

        try {
        // Idempotency: the lock only stops concurrent calls — a sequential
        // re-run (wizard retry, back button, second onboarding pass) would
        // mint a second Retell agent + LLM. If this user already has an
        // agent of this type, return it instead of provisioning again.
        const requestedAgentType = body.agent_type || 'inbound';
        const { data: existingAgent, error: existingErr } = await serviceSupabase
          .from('agents')
          .select('id, retell_agent_id')
          .eq('user_id', userId)
          .eq('agent_type', requestedAgentType)
          .limit(1)
          .maybeSingle();
        if (existingErr) {
          console.error('[retell-agents] Idempotency pre-check failed:', existingErr);
          return {
            statusCode: 500,
            headers,
            body: JSON.stringify({ error: 'Could not verify existing agents. Please try again.' }),
          };
        }
        const setupWorkspace = body.refresh_setup_draft === true && existingAgent
          ? await findWorkspaceForUser<{ id: string; setup_completed: boolean }>(userId, 'id, setup_completed')
          : null;
        const refreshDraft = !!setupWorkspace && setupWorkspace.setup_completed === false;
        if (existingAgent?.retell_agent_id && !refreshDraft) {
          console.log(`[retell-agents] create_full skipped — ${requestedAgentType} agent already exists for user ${userId}`);
          return {
            statusCode: 200,
            headers,
            body: JSON.stringify({
              success: true,
              agent_id: existingAgent.retell_agent_id,
              supabase_agent_id: existingAgent.id,
              already_provisioned: true,
            }),
          };
        }

        // Step 0: Scrape website with Firecrawl if URL provided — adds rich content to KB
        if (body.website_url && body.skip_website_scrape !== true) {
          try {
            const scrapeBaseUrl = process.env.URL || process.env.DEPLOY_URL || 'https://boltcall.org';
            const scrapeRes = await fetch(`${scrapeBaseUrl}/.netlify/functions/firecrawl-scrape`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', ...getInternalSecretHeaders() },
              body: JSON.stringify({ url: body.website_url }),
              // Bound this so a slow scrape can't eat the whole function's timeout budget.
              signal: AbortSignal.timeout(8000),
            });

            if (scrapeRes.ok) {
              const scraped = await scrapeRes.json();
              const scrapedContent = scraped.markdown || scraped.content || '';

              if (scrapedContent && scrapedContent.length > 100) {
                // Add scraped website content as a KB entry
                if (!body.knowledge_base_texts) body.knowledge_base_texts = [];
                body.knowledge_base_texts.push({
                  title: `Website Content — ${scraped.title || body.website_url}`,
                  text: scrapedContent.substring(0, 30000), // Limit to 30k chars for prompt
                });
                console.log(`[retell-agents] Scraped website via ${scraped.source || 'unknown'}: ${scrapedContent.length} chars`);
              }
            }
          } catch (scrapeErr) {
            console.error('[retell-agents] Website scrape failed (non-blocking):', scrapeErr);
          }
        }

        // Step 1: Store KB in Supabase (NOT Retell — saves $64+/mo)
        // Tier 1 (prompt) entries get injected into the LLM prompt
        // Tier 2 (search) entries are searchable via search_knowledge_base tool
        // Skip if kb_folder_id already provided — KB was created by the primary agent; don't duplicate entries
        let supabaseKbId: string | null = null;
        if (body.knowledge_base_texts?.length && !body.kb_folder_id && !existingAgent?.retell_agent_id) {
          try {
            const kbBaseUrl = process.env.URL || process.env.DEPLOY_URL || 'https://boltcall.org';
            const kbRes = await fetch(`${kbBaseUrl}/.netlify/functions/kb-search`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                ...(authHeader ? { Authorization: authHeader } : {}),
              },
              body: JSON.stringify({
                action: 'add_batch',
                userId: body.user_id,
                entries: body.knowledge_base_texts.map((text: any) => ({
                  title: typeof text === 'string' ? text.split('\n')[0].slice(0, 100) : text.title || 'Knowledge Entry',
                  content: typeof text === 'string' ? text : text.text || text.content || '',
                  category: 'business_info',
                  tier: 'prompt', // Core business info goes in prompt
                })),
              }),
            });
            if (kbRes.ok) {
              const kbData = await kbRes.json();
              console.log(`[retell-agents] Saved ${kbData.added} KB entries to Supabase`);
            }
          } catch (kbErr) {
            console.error('[retell-agents] KB save to Supabase failed (non-blocking):', kbErr);
          }
        }

        // Step 2: Generate professional prompt (or use legacy fallback)
        let generalPrompt: string;
        let beginMessage: string | undefined;

        if (body.prompt_config) {
          // Country is normalized (names → ISO-2, fail-closed disclosure) inside generate-agent-prompt.
          const generated = await generateProfessionalPrompt(body.prompt_config);
          generalPrompt = generated.prompt;
          beginMessage = generated.beginMessage;
        } else if (body.general_prompt) {
          generalPrompt = body.general_prompt;
          beginMessage = body.begin_message ? ensureDisclosure(body.begin_message, body.business_name) : body.begin_message;
        } else {
          generalPrompt = buildAgentPrompt(body.business_name);
        }

        // Inject KB text directly into the prompt (Tier 1 — XML document format)
        if (body.knowledge_base_texts?.length) {
          generalPrompt += '\n\n## Business Knowledge Base\nBelow is your structured knowledge base. Each document contains a question and answer. Use this information to answer accurately, but REPHRASE answers in your own tone and style — never read them verbatim.\n\n<knowledge_base>\n';
          for (const text of body.knowledge_base_texts) {
            const content = typeof text === 'string' ? text : text.text || text.content || '';
            const title = typeof text === 'string' ? '' : text.title;
            if (content) generalPrompt += `${title ? `### ${title}\n` : ''}${content}\n`;
          }
          generalPrompt += '</knowledge_base>\n';
        }

        if (existingAgent?.retell_agent_id && refreshDraft) {
          const agentId = existingAgent.retell_agent_id;
          const current = await client.agent.retrieve(agentId);
          if (current.response_engine.type === 'retell-llm') {
            await client.llm.update(current.response_engine.llm_id, buildRetellLlmConfig({
              generalPrompt, beginMessage, transferNumber: body.transfer_number || '',
            }) as Parameters<typeof client.llm.update>[1]);
          }
          const updated = await client.agent.update(agentId, {
            ...(body.voice_id ? { voice_id: body.voice_id } : {}),
            ...(body.agent_name ? { agent_name: body.agent_name } : {}),
          });
          const { error } = await serviceSupabase.from('agents').update({
            name: updated.agent_name,
            voice_id: updated.voice_id,
            transfer_phone_number: body.transfer_number || null,
            system_prompt: generalPrompt,
            begin_message: beginMessage || null,
            system_prompt_synced_at: new Date().toISOString(),
          }).eq('id', existingAgent.id).eq('user_id', userId);
          if (error) throw error;
          const { data: folder } = await serviceSupabase.from('agent_kb_folders')
            .select('kb_folder_id').eq('agent_id', existingAgent.id).limit(1).maybeSingle();
          return { statusCode: 200, headers, body: JSON.stringify({
            success: true, agent_id: agentId, supabase_agent_id: existingAgent.id, kb_folder_id: folder?.kb_folder_id,
          }) };
        }

        // Step 3: Determine response engine
        let responseEngine;
        // Track the LLM created in this handler so we can roll it back if a
        // later step (Supabase agent insert) fails and we bail out.
        let createdLlmId: string | null = null;
        const customLlmUrl = customLlmWebsocketUrl();

        if (body.llm_id) {
          responseEngine = { type: 'retell-llm' as const, llm_id: body.llm_id };
        } else if (body.llm_websocket_url) {
          responseEngine = { type: 'custom-llm' as const, llm_websocket_url: body.llm_websocket_url };
        } else if (customLlmUrl) {
          // Opt-in Azure custom LLM (RETELL_CUSTOM_LLM_ENABLED=true) — no Retell LLM; prompt lives in Supabase agents table
          responseEngine = { type: 'custom-llm' as const, llm_websocket_url: customLlmUrl };
        } else {
          // Default: Retell-managed LLM with booking/transfer/end_call/lookup/KB/SMS tools
          const llm = await client.llm.create(buildRetellLlmConfig({
            generalPrompt,
            beginMessage,
            transferNumber: body.transfer_number || '',
          }) as any);
          createdLlmId = llm.llm_id;
          responseEngine = { type: 'retell-llm' as const, llm_id: llm.llm_id };
        }

        // Step 4: Create agent with the response engine + default config.
        // Prefer body.agent_name so callers can distinguish inbound vs
        // speed-to-lead agents in the Retell dashboard; fall back to the
        // "{business} AI Receptionist" default only when unset.
        const webhookUrl = `${(process.env.URL || process.env.DEPLOY_URL || 'https://boltcall.org')}/.netlify/functions/retell-webhook`;
        const resolvedAgentName = body.agent_name || `${body.business_name} AI Receptionist`;
        let agent;
        try {
          agent = await client.agent.create({
            agent_name: resolvedAgentName,
            voice_id: body.voice_id || getDefaultVoiceForCountry(body.country, body.voice_gender),
            language: body.language || 'en-US',
            response_engine: responseEngine,
            webhook_url: webhookUrl,
            ...getDefaultAgentConfig(body.language),
          } as any);
        } catch (agentCreateErr) {
          // Roll back the LLM we minted in Step 3 so it does not orphan a
          // billable Retell resource; then let the outer catch return 5xx.
          if (createdLlmId) {
            try {
              await client.llm.delete(createdLlmId);
            } catch (rollbackErr) {
              console.error('[retell-agents] LLM rollback failed after agent.create error:', rollbackErr);
            }
          }
          throw agentCreateErr;
        }

        // Step 5: Register agent in Cekura + create test scenarios (don't run yet).
        // Awaited on purpose: Netlify Functions terminate the moment the
        // handler returns, so a `void (async () => { ... })()` here was
        // getting killed mid-flight on cold containers (and its result
        // could never reach the JSON response body either). Latency cost
        // is ~2-4s for two sequential fetches — acceptable during a
        // one-shot onboarding flow. Errors are swallowed so a Cekura
        // outage still lets the agent finish provisioning.
        const cekuraSetup: { success: boolean } = { success: false };
        try {
          const baseUrl = process.env.URL || process.env.DEPLOY_URL || 'https://boltcall.org';

          const registerRes = await fetch(`${baseUrl}/.netlify/functions/cekura-test`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...getInternalSecretHeaders() },
            body: JSON.stringify({
              action: 'register_agent',
              retell_agent_id: agent.agent_id,
              agent_name: `${body.business_name} AI Receptionist`,
              phone_number: body.phone_number,
              language: body.language,
            }),
            signal: AbortSignal.timeout(6000),
          });

          if (registerRes.ok) {
            const registerData = await registerRes.json();
            const cekuraAgentId = registerData.cekura_agent_id;

            const evalRes = await fetch(`${baseUrl}/.netlify/functions/cekura-test`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', ...getInternalSecretHeaders() },
              body: JSON.stringify({
                action: 'create_evaluators',
                cekura_agent_id: cekuraAgentId,
                agent_name: `${body.business_name} AI Receptionist`,
                business_name: body.business_name,
              }),
              signal: AbortSignal.timeout(6000),
            });
            cekuraSetup.success = evalRes.ok;
          }
        } catch (testErr) {
          console.error('Cekura setup failed (non-blocking):', testErr);
        }

        // Step 6: Save agent to Supabase agents table + create/link KB folder
        let supabaseAgentId: string | null = null;
        let kbFolderId: string | null = body.kb_folder_id || null;
        // Collect non-fatal KB-linkage failures so the response can tell the UI
        // the agent exists but its knowledge base wasn't attached (instead of
        // swallowing the errors into the server log and reporting plain success).
        const kbWarnings: string[] = [];

        const sb = serviceSupabase;
        if (body.user_id) {
          try {
            // 6a: Insert agent row into Supabase
            const agentDirection = (body.agent_type || 'inbound').startsWith('outbound') ? 'outbound' : 'inbound';
            const agentName = body.agent_name || `${body.business_name} AI Receptionist`;
            // Best-effort: a failed lookup must not orphan the Retell agent.
            const workspace = await findWorkspaceForUser<{ id: string }>(userId, 'id').catch(() => null);
            const agentTable = sb.from('agents');
            const agentPatch = {
                user_id: body.user_id,
                workspace_id: workspace?.id || null,
                business_profile_id: body.business_profile_id || null,
                // sync_transfer_config rebuilds the transfer tool from this column.
                transfer_phone_number: body.transfer_number || null,
                name: agentName,
                description: body.agent_type === 'inbound'
                  ? 'Answers incoming calls — booking, FAQs, transfers'
                  : `Outbound agent — ${body.agent_type || 'speed to lead'}`,
                agent_type: body.agent_type || 'inbound',
                status: 'active',
                voice_id: agent.voice_id || body.voice_id || null,
                language: body.language || 'en',
                retell_agent_id: agent.agent_id,
                // Mirror the prompt to Supabase so SMS/email/WhatsApp responders
                // can read the same canonical prompt the voice agent uses.
                system_prompt: generalPrompt || null,
                system_prompt_synced_at: generalPrompt ? new Date().toISOString() : null,
                begin_message: beginMessage || null,
            };
            const writeAgent = existingAgent
              ? agentTable.update(agentPatch).eq('id', existingAgent.id).eq('user_id', userId)
              : agentTable.insert(agentPatch);
            const { data: agentRow, error: agentErr } = await writeAgent.select('id').single();

            if (agentErr) {
              // Hard-fail: the Supabase agent row is the client's source of
              // truth. If we can't save it, roll back the Retell agent (and
              // any LLM we minted for it) so a retry does not double-provision
              // billable resources, and surface a 5xx so the client stops
              // polling for a phantom "agent".
              console.error('[retell-agents] Supabase agent insert failed — rolling back Retell resources:', agentErr);
              try {
                await client.agent.delete(agent.agent_id);
              } catch (rollbackErr) {
                console.error('[retell-agents] Retell agent rollback failed:', rollbackErr);
              }
              if (createdLlmId) {
                try {
                  await client.llm.delete(createdLlmId);
                } catch (rollbackErr) {
                  console.error('[retell-agents] Retell LLM rollback failed:', rollbackErr);
                }
              }
              return {
                statusCode: 500,
                headers,
                body: JSON.stringify({
                  error: 'Could not save the agent record. Please try again.',
                  code: 'supabase_agent_insert_failed',
                }),
              };
            }
            supabaseAgentId = agentRow.id;
            console.log(`[retell-agents] Saved agent to Supabase: ${supabaseAgentId}`);

            // 6b: Create "Business Profile" KB folder (or reuse if kb_folder_id passed)
            if (!kbFolderId && body.business_profile_id) {
              const { data: folderRow, error: folderErr } = await sb
                .from('kb_folders')
                .insert({
                  business_profile_id: body.business_profile_id,
                  user_id: body.user_id,
                  name: 'Business Profile',
                  description: 'Your core business information, services, FAQs, and policies',
                  icon: 'building',
                  is_default: true,
                })
                .select('id')
                .single();

              if (folderErr) {
                console.error('[retell-agents] KB folder creation failed:', folderErr);
                kbWarnings.push('Could not create the knowledge base folder.');
              } else {
                kbFolderId = folderRow.id;
                console.log(`[retell-agents] Created KB folder: ${kbFolderId}`);
              }
            }

            // 6c: Assign KB docs to the folder
            if (kbFolderId) {
              const { error: updateErr } = await sb
                .from('knowledge_base')
                .update({ kb_folder_id: kbFolderId })
                .eq('user_id', body.user_id)
                .is('kb_folder_id', null);

              if (updateErr) {
                console.error('[retell-agents] KB doc folder assignment failed:', updateErr);
                kbWarnings.push('Could not attach your knowledge base documents to the folder.');
              }
            }

            // 6d: Link agent to KB folder
            if (supabaseAgentId && kbFolderId) {
              const { error: linkErr } = await sb
                .from('agent_kb_folders')
                .insert({ agent_id: supabaseAgentId, kb_folder_id: kbFolderId })
                .select();

              if (linkErr) {
                console.error('[retell-agents] Agent-folder link failed:', linkErr);
                kbWarnings.push('Could not link the agent to its knowledge base.');
              }
            }
          } catch (dbErr) {
            console.error('[retell-agents] Supabase operations failed:', dbErr);
            kbWarnings.push('Knowledge base setup did not complete.');
          }
        }

        return {
          statusCode: 200,
          headers,
          body: JSON.stringify({
            success: true,
            knowledge_base_id: supabaseKbId || null,
            agent_id: agent.agent_id,
            supabase_agent_id: supabaseAgentId,
            kb_folder_id: kbFolderId,
            agent,
            prompt_used: body.prompt_config ? 'professional' : body.general_prompt ? 'custom' : 'legacy',
            cekura_setup: cekuraSetup,
            // Present only when the agent saved but its KB didn't fully attach —
            // lets the UI show a "KB not attached" notice instead of silent success.
            kb_warnings: kbWarnings.length ? kbWarnings : undefined,
          }),
        };
        } finally {
          const lockDelete = serviceSupabase
            .from('provisioning_locks')
            .delete()
            .eq('user_id', userId);
          if (ownLockedAt) {
            // Predicate on the exact timestamp we saw at acquire — a lock
            // reissued to a different concurrent call has a newer
            // locked_at and won't match.
            await lockDelete.eq('locked_at', ownLockedAt);
          } else {
            await lockDelete;
          }
        }
      }

      // Create a web call for testing the agent in-browser
      if (action === 'create_web_call') {
        if (!body.agent_id) {
          return { statusCode: 400, headers, body: JSON.stringify({ error: 'agent_id required' }) };
        }
        if (!(await userOwnsAgent(userId, body.agent_id))) {
          return { statusCode: 403, headers, body: JSON.stringify({ error: 'Not authorized to create a call for this agent' }) };
        }

        // A/B traffic split (batch-2 task 6): if this agent has an active
        // ab_testing prompt version, route split_pct of web calls to the
        // variant agent and stamp the version id into call metadata so the
        // scorer can attribute the call to the experiment arm.
        let targetAgentId: string = body.agent_id;
        const callMetadata: Record<string, unknown> = { ...(body.metadata || {}) };
        try {
          const { data: abVersion } = await getSupabaseAdmin()
            .from('retell_prompt_versions')
            .select('id, rollback_data')
            .eq('status', 'ab_testing')
            .eq('rollback_data->experiment->>base_retell_agent_id', body.agent_id)
            .limit(1)
            .maybeSingle();
          const exp = ((abVersion?.rollback_data || {}) as any).experiment || {};
          if (abVersion && exp.variant_retell_agent_id) {
            const splitPct = Number(exp.shadow_split_pct) || 50;
            if (Math.random() * 100 < splitPct) {
              targetAgentId = exp.variant_retell_agent_id;
              callMetadata.prompt_version_id = abVersion.id;
              callMetadata.ab_arm = 'variant';
            } else {
              callMetadata.ab_arm = 'control';
            }
          }
        } catch (abErr) {
          console.warn('[retell-agents] AB split lookup failed, using base agent:', abErr);
        }

        const webCall = await client.call.createWebCall({
          agent_id: targetAgentId,
          metadata: callMetadata,
        });
        return {
          statusCode: 200,
          headers,
          body: JSON.stringify({
            success: true,
            call_id: webCall.call_id,
            access_token: webCall.access_token,
          }),
        };
      }

      // Sync knowledge base — replace all text sources in an existing Retell KB
      if (action === 'sync_kb') {
        const { knowledge_base_id, knowledge_base_texts, knowledge_base_urls } = body;
        if (!knowledge_base_id) {
          return { statusCode: 400, headers, body: JSON.stringify({ error: 'knowledge_base_id required' }) };
        }
        if (!(await userOwnsKnowledgeBase(client, userId, knowledge_base_id))) {
          return { statusCode: 403, headers, body: JSON.stringify({ error: 'Not authorized to sync this knowledge base' }) };
        }

        if (!knowledge_base_texts?.length && !knowledge_base_urls?.length) {
          return { statusCode: 400, headers, body: JSON.stringify({ error: 'No sources to add' }) };
        }

        // Step 1: Delete all existing text sources to avoid duplicates
        const existing = await client.knowledgeBase.retrieve(knowledge_base_id);
        const textSources = (existing.knowledge_base_sources || []).filter(
          (s: any) => s.type === 'text'
        );
        for (const source of textSources) {
          try {
            await client.knowledgeBase.deleteSource(knowledge_base_id, (source as any).source_id);
          } catch (e) {
            console.error(`Failed to delete source ${(source as any).source_id}:`, e);
          }
        }

        // Step 2: Add fresh sources
        const addParams: any = {};
        if (knowledge_base_texts?.length) addParams.knowledge_base_texts = knowledge_base_texts;
        if (knowledge_base_urls?.length) addParams.knowledge_base_urls = knowledge_base_urls;

        const updated = await client.knowledgeBase.addSources(knowledge_base_id, addParams);
        return {
          statusCode: 200,
          headers,
          body: JSON.stringify({
            success: true,
            knowledge_base_id: updated.knowledge_base_id,
            sources_deleted: textSources.length,
            sources_added: (knowledge_base_texts?.length || 0) + (knowledge_base_urls?.length || 0),
          }),
        };
      }

      // Migrate all existing agents to use the Azure custom LLM WebSocket brain.
      // Retell does not allow changing response_engine type in-place, so the strategy is:
      // 1. Get current Retell agent config (voice, webhook, etc.)
      // 2. Create a new agent with custom-llm engine and the same config
      // 3. Update Supabase retell_agent_id with the new agent ID
      // 4. Delete the old Retell agent
      if (action === 'migrate_to_azure') {
        const wsUrl = customLlmWebsocketUrl();
        if (!wsUrl) {
          return { statusCode: 400, headers, body: JSON.stringify({ error: 'Custom LLM disabled (set RETELL_CUSTOM_LLM_ENABLED=true and RETELL_LLM_WEBSOCKET_URL)' }) };
        }
        const sb = getSupabaseAdmin();
        if (!(await isPlatformRetellAdmin(event, sb))) {
          return { statusCode: 403, headers, body: JSON.stringify({ error: 'Founder or platform admin required' }) };
        }
        const { data: agentRows, error: fetchErr } = await sb
          .from('agents')
          .select('id, retell_agent_id')
          .not('retell_agent_id', 'is', null);
        if (fetchErr) {
          return { statusCode: 500, headers, body: JSON.stringify({ error: fetchErr.message }) };
        }
        let updated = 0;
        let skipped = 0;
        let failed = 0;
        const results: Array<{ old_id: string; new_id?: string; status: string }> = [];
        for (const row of (agentRows || [])) {
          try {
            // Get current Retell agent to check engine type and preserve settings
            const existing = await client.agent.retrieve(row.retell_agent_id);
            if ((existing.response_engine as any)?.type === 'custom-llm') {
              skipped++;
              results.push({ old_id: row.retell_agent_id, status: 'already_custom_llm' });
              continue;
            }
            // Create replacement agent with custom-llm, preserving all voice/webhook settings
            const newAgent = await client.agent.create({
              agent_name: existing.agent_name,
              response_engine: { type: 'custom-llm' as const, llm_websocket_url: wsUrl },
              voice_id: existing.voice_id,
              language: existing.language as any,
              webhook_url: existing.webhook_url,
              enable_backchannel: existing.enable_backchannel,
              backchannel_frequency: existing.backchannel_frequency,
              backchannel_words: existing.backchannel_words,
              ambient_sound: existing.ambient_sound as any,
              interruption_sensitivity: existing.interruption_sensitivity,
              begin_message_delay_ms: existing.begin_message_delay_ms,
              max_call_duration_ms: existing.max_call_duration_ms,
              end_call_after_silence_ms: existing.end_call_after_silence_ms,
            } as any);
            // Refuse to delete the old Retell agent while any phone number
            // still routes to it — Retell blocks it, and even if it didn't
            // the drop would break inbound calls until the phone binding
            // catches up to the new agent id.
            let phoneStillBound = false;
            try {
              const phones = await client.phoneNumber.list();
              phoneStillBound = (phones as any[]).some((p) => {
                if (Array.isArray(p.inbound_agents)) {
                  return p.inbound_agents.some((a: any) => a?.agent_id === row.retell_agent_id);
                }
                return p.inbound_agent_id === row.retell_agent_id;
              });
            } catch (phoneErr) {
              console.error(`[migrate_to_azure] phone lookup failed for ${row.retell_agent_id}, refusing to delete:`, phoneErr);
              phoneStillBound = true;
            }
            if (phoneStillBound) {
              skipped++;
              results.push({ old_id: row.retell_agent_id, new_id: newAgent.agent_id, status: 'created_new_kept_old_phone_bound' });
              continue;
            }
            // Update Supabase with new agent ID
            await sb.from('agents').update({ retell_agent_id: newAgent.agent_id }).eq('id', row.id);
            await client.agent.delete(row.retell_agent_id);
            updated++;
            results.push({ old_id: row.retell_agent_id, new_id: newAgent.agent_id, status: 'migrated' });
          } catch (e) {
            console.error(`[migrate_to_azure] Failed for ${row.retell_agent_id}:`, e);
            failed++;
            results.push({ old_id: row.retell_agent_id, status: 'failed' });
          }
        }
        return {
          statusCode: 200,
          headers,
          body: JSON.stringify({ success: true, updated, skipped, failed, websocket_url: wsUrl, results }),
        };
      }

      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'Invalid action. Use: create_kb, create_agent, create_full, create_web_call, sync_kb, or migrate_to_azure' }),
      };
    }

    // PUT /retell-agents — update agent or LLM
    if (event.httpMethod === 'PUT') {
      const body = JSON.parse(event.body || '{}');

      // Rebuild the transfer_call tool from agents.transfer_phone_number +
      // transfer_rules and push it to the agent's Retell LLM. Only meaningful
      // for retell-llm agents — custom-llm (Azure WS) agents manage their own
      // tools and are skipped with a clear reason instead of silently no-op'ing.
      if (body.action === 'sync_transfer_config' && body.retell_agent_id) {
        const retellAgentId = String(body.retell_agent_id);
        if (!(await userOwnsAgent(userId, retellAgentId))) {
          return { statusCode: 403, headers, body: JSON.stringify({ error: 'Not authorized to modify this agent' }) };
        }

        const sb = getSupabaseAdmin();
        const { data: agentRow, error: agentRowErr } = await sb
          .from('agents')
          .select('id, transfer_phone_number')
          .eq('retell_agent_id', retellAgentId)
          .single();
        if (agentRowErr || !agentRow) {
          return { statusCode: 404, headers, body: JSON.stringify({ error: 'Agent not found in Supabase' }) };
        }

        const { data: rules } = await sb
          .from('transfer_rules')
          .select('condition_type, condition_value, destination_number, priority')
          .eq('agent_id', agentRow.id)
          .order('priority', { ascending: true });

        const retellAgent = await client.agent.retrieve(retellAgentId).catch(() => null);
        const llmId = (retellAgent as any)?.response_engine?.llm_id;
        if (!llmId) {
          return {
            statusCode: 200,
            headers,
            body: JSON.stringify({ success: false, skipped: true, reason: 'Agent does not use a Retell-managed LLM (custom-llm agents manage their own tools)' }),
          };
        }

        const webhookBaseUrl = process.env.URL || process.env.DEPLOY_URL || 'https://boltcall.org';
        const generalTools = buildGeneralTools({
          transferNumber: agentRow.transfer_phone_number || undefined,
          transferRules: (rules || []) as TransferRule[],
          baseUrl: webhookBaseUrl,
        });

        await client.llm.update(llmId, { general_tools: generalTools } as any);

        return { statusCode: 200, headers, body: JSON.stringify({ success: true, llm_id: llmId, rule_count: (rules || []).length }) };
      }

      // Update LLM prompt directly
      if (body.action === 'update_llm' && body.llm_id) {
        const { llm_id, ...llmUpdates } = body;
        delete llmUpdates.action;

        // Verify the LLM belongs to one of the user's agents before mutating.
        const ownedAgentIds = await getUserAgentIds(userId);
        const userAgents = await Promise.all(
          ownedAgentIds.map((id) => client.agent.retrieve(id).catch(() => null)),
        );
        const ownsLlm = userAgents.some(
          (a: any) => a?.response_engine?.llm_id === llm_id,
        );
        if (!ownsLlm) {
          return { statusCode: 403, headers, body: JSON.stringify({ error: 'Not authorized to modify this LLM' }) };
        }

        const llm = await client.llm.update(llm_id, llmUpdates as any);
        const updatedPrompt = (llm as any).general_prompt as string | undefined;

        // Mirror new prompt to Supabase so text responders match voice. Find
        // the matching agent row by retell_agent_id (must look up via the LLM
        // since the request only has llm_id).
        if (updatedPrompt) {
          try {
            const sb = getSupabaseAdmin();
            if (sb) {
              const allAgents = await listRetellVoiceAgents<any>(apiKey);
              const matchingAgent = (allAgents || []).find(
                (a: any) => a.response_engine?.llm_id === llm_id,
              );
              if (matchingAgent?.agent_id) {
                await sb
                  .from('agents')
                  .update({
                    system_prompt: updatedPrompt,
                    system_prompt_synced_at: new Date().toISOString(),
                  })
                  .eq('retell_agent_id', matchingAgent.agent_id);
              }
            }
          } catch (mirrorErr) {
            console.warn('[retell-agents] system_prompt mirror failed:', mirrorErr instanceof Error ? mirrorErr.message : mirrorErr);
          }
        }

        return { statusCode: 200, headers, body: JSON.stringify({ success: true, llm_id: llm.llm_id, prompt_length: updatedPrompt?.length || 0 }) };
      }

      // Update agent
      const { agent_id, ...updates } = body;
      if (!agent_id) {
        return { statusCode: 400, headers, body: JSON.stringify({ error: 'agent_id required' }) };
      }
      if (!(await userOwnsAgent(userId, agent_id))) {
        return { statusCode: 403, headers, body: JSON.stringify({ error: 'Not authorized to modify this agent' }) };
      }
      const agent = await client.agent.update(agent_id, { ...updates, opt_in_signed_url: true } as any);
      return { statusCode: 200, headers, body: JSON.stringify({ success: true, agent }) };
    }

    // DELETE /retell-agents?agent_id=xxx
    if (event.httpMethod === 'DELETE') {
      const agentId = event.queryStringParameters?.agent_id;
      if (!agentId) {
        return { statusCode: 400, headers, body: JSON.stringify({ error: 'agent_id required' }) };
      }
      if (!(await userOwnsAgent(userId, agentId))) {
        return { statusCode: 403, headers, body: JSON.stringify({ error: 'Not authorized to delete this agent' }) };
      }
      await client.agent.delete(agentId);
      return { statusCode: 200, headers, body: JSON.stringify({ success: true }) };
    }

    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };
  } catch (error) {
    console.error('retell-agents error:', error);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({
        error: 'Retell agent operation failed',
        details: error instanceof Error ? error.message : 'Unknown error',
      }),
    };
  }
};

export const testHandler = handler;
export default withLegacyHandler(handler, { strictCors: true });
