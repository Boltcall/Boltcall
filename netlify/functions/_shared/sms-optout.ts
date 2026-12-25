import type { SupabaseClient } from '@supabase/supabase-js';
import { maskPhone } from './redact-secrets';
import { notifyError } from './notify';
import { toE164 } from './twilio-from-number';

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

export const OPTED_OUT_ERROR = 'Recipient has opted out of SMS (replied STOP)';

/** Which of these numbers replied STOP. Throws if that can't be checked: never text blind. */
export async function getOptedOut(supabase: SupabaseClient, toList: string[]): Promise<Set<string>> {
  const keys = [...new Set(toList.flatMap((to) => [to, toE164(to)]).filter(Boolean))];
  const { data, error } = await supabase.from('sms_optouts').select('phone').in('phone', keys);
  if (error) throw new Error(`Opt-out check failed: ${error.message}`);
  const blocked = new Set((data || []).map((r: any) => r.phone));
  return new Set(toList.filter((to) => blocked.has(to) || blocked.has(toE164(to))));
}
