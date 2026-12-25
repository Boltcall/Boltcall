import { Handler } from '@netlify/functions';
import { createClient } from '@supabase/supabase-js';
import { notifyError } from './_shared/notify';
import { authorizeRunner } from './_shared/agency-runner-auth';
import { withLegacyHandler } from './_shared/runtime-compat';
import { resolveTwilioFromNumber } from './_shared/twilio-from-number';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || 'https://puszjwovldwgitfpsnfm.supabase.co';

function getServiceClient() {
  return createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

/**
 * Sequence Processor — runs every 5 minutes via Netlify scheduled functions.
 * Finds active enrollments where the next step is due, inserts the step's message
 * into scheduled_messages (which the message-dispatcher will then send), and
 * advances the enrollment to the next step.
 */
const handler: Handler = async (event) => {
  if (event.httpMethod && !['GET', 'POST'].includes(event.httpMethod)) {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  const authz = await authorizeRunner(event);
  if (!authz.ok) {
    return { statusCode: authz.status, body: JSON.stringify({ error: authz.message }) };
  }

  const supabase = getServiceClient();

  try {
    const now = new Date().toISOString();

    // Find active enrollments where next_step_at is due
    const { data: dueEnrollments, error: fetchError } = await supabase
      .from('followup_enrollments')
      .select(`
        id,
        user_id,
        current_step,
        followup_sequences!inner(is_active)
      `)
      .eq('status', 'active')
      .eq('followup_sequences.is_active', true)
      .lte('next_step_at', now)
      .order('next_step_at')
      .limit(100);

    if (fetchError) {
      console.error('[sequence-processor] Failed to fetch due enrollments:', fetchError);
      await notifyError('sequence-processor: Fetch failed', fetchError);
      return { statusCode: 500, body: JSON.stringify({ error: 'Failed to fetch enrollments' }) };
    }

    if (!dueEnrollments || dueEnrollments.length === 0) {
      return { statusCode: 200, body: JSON.stringify({ processed: 0 }) };
    }

    let processed = 0;
    let completed = 0;

    let failed = 0;
    for (const enrollment of dueEnrollments) {
      try {
        const args = { p_id: enrollment.id, p_cursor: enrollment.current_step };
        let result = await supabase.rpc('advance_followup', args);
        if (result.error) throw result.error;
        if (result.data === 'needs_call') {
          const [agent, fromNumber] = await Promise.all([
            supabase.from('agents').select('retell_agent_id, api_keys')
              .eq('user_id', enrollment.user_id).limit(1).maybeSingle(),
            resolveTwilioFromNumber(supabase, enrollment.user_id, null),
          ]);
          if (agent.error) throw agent.error;
          const agentId = agent.data?.retell_agent_id || agent.data?.api_keys?.retell_agent_id;
          if (!agentId || !fromNumber) throw new Error('Call retry requires an agent and phone line');
          result = await supabase.rpc('advance_followup', {
            ...args, p_call: { agent_id: agentId, from_number: fromNumber },
          });
          if (result.error) throw result.error;
        }
        if (result.data === 'skipped') continue;
        if (result.data === 'completed') completed++;
        processed++;
      } catch (error) {
        failed++;
        console.error('[sequence-processor] Enrollment failed', enrollment.id, error);
        // Rotate failures out of the oldest 100 without moving a cursor that
        // another worker already committed, or reviving a cancelled enrollment.
        const { error: retryError } = await supabase.from('followup_enrollments')
          .update({ next_step_at: new Date(Date.now() + 5 * 60_000).toISOString() })
          .eq('id', enrollment.id)
          .eq('status', 'active')
          .eq('current_step', enrollment.current_step)
          .lte('next_step_at', now);
        if (retryError) console.error('[sequence-processor] Retry scheduling failed', retryError);
      }
    }

    console.log(`[sequence-processor] Processed: ${processed}, Completed: ${completed}`);

    return {
      statusCode: failed ? 500 : 200,
      body: JSON.stringify({ processed, completed, failed }),
    };
  } catch (err: any) {
    console.error('[sequence-processor] Error:', err);
    await notifyError('sequence-processor: Unhandled exception', err);
    return { statusCode: 500, body: JSON.stringify({ error: 'Sequence processing failed' }) };
  }
};

export const testHandler = handler;
export default withLegacyHandler(handler);
