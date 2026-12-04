import { supabase } from '../../lib/supabase';
import { authedFetch } from '../../lib/authedFetch';

// Post-payment activation for /start?from=go-live: after the agent is built, give the
// firm their number. Server side, twilio-numbers 'purchase' provisions from Retell's
// pool and attaches both agents. This module only decides WHETHER to call it.

export type ActivationResult =
  | { status: 'ready'; number: string }
  | { status: 'payment_pending' }
  | { status: 'error'; message: string };

interface Options {
  pollMs?: number;
  maxPolls?: number;
}

async function hasPaidSubscription(userId: string) {
  const { data } = await supabase
    .from('subscriptions')
    .select('id')
    .eq('user_id', userId)
    .in('status', ['active', 'trialing'])
    .limit(1)
    .maybeSingle();
  return !!data;
}

export async function activateNumber(
  userId: string,
  firm: string,
  { pollMs = 3000, maxPolls = 10 }: Options = {},
): Promise<ActivationResult> {
  // Once per workspace: a number already exists, so never buy another.
  const { data: existing } = await supabase
    .from('phone_numbers')
    .select('phone_number')
    .eq('user_id', userId)
    .eq('status', 'active')
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();
  if (existing?.phone_number) return { status: 'ready', number: existing.phone_number };

  // Paid users only. PayPal activates the subscription through a webhook, which can
  // land a few seconds after the browser returns, so poll briefly before giving up.
  let paid = await hasPaidSubscription(userId);
  for (let i = 0; !paid && i < maxPolls; i += 1) {
    await new Promise((r) => setTimeout(r, pollMs));
    paid = await hasPaidSubscription(userId);
  }
  if (!paid) return { status: 'payment_pending' };

  try {
    const res = await authedFetch('/.netlify/functions/twilio-numbers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'purchase', country_code: 'US', friendly_name: firm || 'Boltcall' }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.phone_number) {
      return { status: 'error', message: body.error || 'We could not set up your number yet.' };
    }
    return { status: 'ready', number: body.phone_number };
  } catch {
    return { status: 'error', message: 'Network error while setting up your number.' };
  }
}

/** 10-digit US national number from E.164 or any formatting. */
export function nationalDigits(e164: string) {
  const d = e164.replace(/\D/g, '');
  return d.length === 11 && d.startsWith('1') ? d.slice(1) : d;
}

export function prettyNumber(e164: string) {
  const n = nationalDigits(e164);
  return n.length === 10 ? `(${n.slice(0, 3)}) ${n.slice(3, 6)}-${n.slice(6)}` : e164;
}

/** Conditional (no answer / busy) forwarding dial codes. `#` is %23 so tel: links keep it. */
export function forwardingCodes(e164: string) {
  const n = nationalDigits(e164);
  return [
    { carrier: 'Verizon', display: `*71${n}`, href: `tel:*71${n}` },
    { carrier: 'AT&T and T-Mobile', display: `**004*${n}#`, href: `tel:**004*${n}%23` },
  ];
}
