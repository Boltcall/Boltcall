import type { SupabaseClient } from '@supabase/supabase-js';
import { maskPhone } from './redact-secrets';
import { notifyError } from './notify';

// SMS opt-out (TCPA), carrier keywords. "cancel" is excluded: it belongs to the
// appointment flow. An opt-out is platform-wide, keyed by phone alone.
export const isOptOut = (body: string) => /^(stop|stopall|unsubscribe|end|quit)$/i.test(body.trim());
export const isOptIn = (body: string) => /^(start|unstop)$/i.test(body.trim());

/** Record a STOP and drop everything already queued for that number. */
export async function recordOptOut(supabase: SupabaseClient, from: string, userId: string | null, source: string) {
  const results = await Promise.all([
    supabase.from('sms_optouts').upsert({ phone: from, user_id: userId }, { onConflict: 'phone' }),
    supabase
      .from('followup_enrollments')
      .update({ status: 'unsubscribed' })
      .eq('contact_phone', from)
      .eq('status', 'active'),
    supabase
      .from('scheduled_messages')
      .update({ status: 'cancelled', error: 'recipient opted out (STOP)' })
      .eq('recipient_phone', from)
      .eq('status', 'scheduled'),
  ]);
  const error = results.find((r) => r.error)?.error;
  if (error) {
    console.error(`[${source}] Opt-out processing failed:`, error);
    await notifyError(`${source}: Opt-out processing failed`, error, { from });
  }
  console.log(`[${source}] Opt-out processed for ${maskPhone(from)}`);
}

export async function removeOptOut(supabase: SupabaseClient, from: string, source: string) {
  const { error } = await supabase.from('sms_optouts').delete().eq('phone', from);
  if (error) console.error(`[${source}] Opt-in processing failed:`, error);
}
