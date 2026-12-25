import { createClient, SupabaseClient } from '@supabase/supabase-js';

const DEFAULT_SUPABASE_URL = 'https://puszjwovldwgitfpsnfm.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB1c3pqd292bGR3Z2l0ZnBzbmZtIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQ2MzI3NzUsImV4cCI6MjEwMDIwODc3NX0.S5bHgXWWdcnB_S9_mUFF2HPbl84dPks9_LBvWAFIQeQ';

/**
 * Lenient Supabase client factory — falls back to the anon key when no service
 * key is configured. Kept for backwards compatibility with read-only/utility
 * paths. Logs a loud warning when degraded.
 *
 * Server-side write paths and JWT verification should use {@link getServiceSupabase}
 * instead, which throws if SUPABASE_SERVICE_KEY is missing.
 */
export function getSupabase(): SupabaseClient {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || DEFAULT_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_KEY || '';
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON_KEY;
  const key = serviceKey || anonKey;
  if (!serviceKey && anonKey) {
    console.warn(
      '[token-utils.getSupabase] SUPABASE_SERVICE_KEY missing — falling back to anon key. ' +
      'Server-side writes will be subject to RLS and may silently fail.',
    );
  }
  return createClient(url, key);
}

/**
 * Service-role URL and key. Throws if SUPABASE_SERVICE_KEY is unset, so a
 * misconfigured environment fails loud instead of silently degrading to anon.
 */
export function getServiceConfig(): { url: string; key: string } {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || DEFAULT_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY || '';
  if (!url || !key) {
    throw new Error('SUPABASE_SERVICE_KEY is required for this operation');
  }
  return { url, key };
}

/** Strict service-role client. */
export function getServiceSupabase(): SupabaseClient {
  const { url, key } = getServiceConfig();
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}

export type TokenCategory =
  | 'ai_voice_minute'
  | 'ai_chat_message'
  | 'sms_sent'
  | 'email_sent'
  | 'email_received'
  | 'email_ai_draft'
  | 'outbound_call'
  | 'lead_processed'
  | 'kb_document_sync'
  | 'web_scrape'
  | 'ai_self_heal'
  | 'ai_kb_extract'
  | 'whatsapp_sent'
  | 'whatsapp_ai_draft'
  | 'ai_qa_success_analysis';

export const TOKEN_COSTS: Record<TokenCategory, number> = {
  ai_voice_minute: 10,
  ai_chat_message: 1,
  sms_sent: 5,
  email_sent: 3,
  email_received: 1,
  email_ai_draft: 8,
  outbound_call: 15,
  lead_processed: 2,
  kb_document_sync: 3,
  web_scrape: 5,
  ai_self_heal: 20,
  ai_kb_extract: 5,
  whatsapp_sent: 6,
  whatsapp_ai_draft: 8,
  ai_qa_success_analysis: 5,
};

interface DeductResult {
  success: boolean;
  tokensDeducted: number;
  remainingBalance: number;
  error?: string;
}

/**
 * Fail-closed pre-send check for billable provider sends: false when the row
 * is missing, unreadable, or short. Deduct with deductTokens after the send.
 */
export async function hasTokenBalance(
  userId: string,
  cost: number,
  supabaseOverride?: SupabaseClient
): Promise<boolean> {
  const supabase = supabaseOverride || getSupabase();
  const { data, error } = await supabase
    .from('token_balances')
    .select('balance, bonus_balance')
    .eq('user_id', userId)
    .maybeSingle();
  if (error || !data) return false;
  return (data.balance || 0) + (data.bonus_balance || 0) >= cost;
}

type DebitResult = DeductResult & { bonusDeduct: number; balanceDeduct: number };

/**
 * Debit `cost` from bonus_balance first, then balance. The UPDATE only lands
 * if the balances are still what we read (compare-and-swap), so two concurrent
 * debits can't both pass the check and clobber each other.
 * ponytail: CAS + 3 retries; a deduct_tokens RPC is the upgrade if contention shows up.
 */
async function debitBalance(supabase: SupabaseClient, userId: string, cost: number): Promise<DebitResult> {
  const fail = (error: string, remainingBalance = 0): DebitResult =>
    ({ success: false, tokensDeducted: 0, remainingBalance, error, bonusDeduct: 0, balanceDeduct: 0 });

  for (let attempt = 0; attempt < 3; attempt++) {
    const { data: balance, error: fetchError } = await supabase
      .from('token_balances')
      .select('balance, bonus_balance, tokens_used_this_period')
      .eq('user_id', userId)
      .single();

    // PGRST116 = no row yet. /start spends tokens before the dashboard has ever
    // loaded, so grant the same 50-credit starter row TokenContext would, then retry.
    if (fetchError?.code === 'PGRST116') {
      const { error: createError } = await supabase
        .from('token_balances')
        .upsert(
          { user_id: userId, balance: 0, bonus_balance: 50, tokens_used_this_period: 0 },
          { onConflict: 'user_id', ignoreDuplicates: true },
        );
      if (createError) return fail(`Failed to create starter balance: ${createError.message}`);
      continue;
    }
    if (fetchError || !balance) return fail(fetchError?.message || 'No token balance found for user');

    const totalAvailable = (balance.balance || 0) + (balance.bonus_balance || 0);
    if (totalAvailable < cost) return fail('Insufficient token balance', totalAvailable);

    const bonusDeduct = Math.min(balance.bonus_balance || 0, cost);
    const balanceDeduct = cost - bonusDeduct;
    const newBonusBalance = (balance.bonus_balance || 0) - bonusDeduct;
    const newBalance = (balance.balance || 0) - balanceDeduct;

    const { data: updated, error: updateError } = await supabase
      .from('token_balances')
      .update({
        bonus_balance: newBonusBalance,
        balance: newBalance,
        tokens_used_this_period: (balance.tokens_used_this_period || 0) + cost,
        updated_at: new Date().toISOString(),
      })
      .eq('user_id', userId)
      .eq('balance', balance.balance)
      .eq('bonus_balance', balance.bonus_balance)
      .select('user_id');

    if (updateError) return fail(`Failed to update balance: ${updateError.message}`, totalAvailable);
    if (updated?.length) {
      return { success: true, tokensDeducted: cost, remainingBalance: newBalance + newBonusBalance, bonusDeduct, balanceDeduct };
    }
    // Lost the race to a concurrent debit — re-read and retry.
  }
  return fail('Token balance changed concurrently; deduction not applied');
}

/**
 * Deduct tokens from a user's balance in a Netlify function context.
 * Deducts from bonus_balance first, then from balance.
 * Also logs the transaction in token_transactions.
 * Failures are returned (not thrown) and always logged here, so callers that
 * ignore the result can't make a missed charge silent.
 */
export async function deductTokens(
  userId: string,
  cost: number,
  category: TokenCategory,
  description: string,
  metadata?: Record<string, unknown>,
  supabaseOverride?: SupabaseClient
): Promise<DeductResult> {
  const supabase = supabaseOverride || getSupabase();

  const debit = await debitBalance(supabase, userId, cost);
  if (!debit.success) {
    console.error(`[token-utils] Deduction failed user=${userId} cost=${cost} category=${category}: ${debit.error}`);
    return { success: false, tokensDeducted: 0, remainingBalance: debit.remainingBalance, error: debit.error };
  }

  // Log the transaction
  const { error: txError } = await supabase.from('token_transactions').insert({
    user_id: userId,
    amount: cost,
    type: 'debit',
    category,
    description,
    metadata: {
      bonus_deducted: debit.bonusDeduct,
      balance_deducted: debit.balanceDeduct,
      ...(metadata || {}),
    },
  });

  if (txError) {
    console.error('Failed to log token transaction:', txError.message);
    // Non-fatal: balance was already deducted, just log the error
  }

  return { success: true, tokensDeducted: cost, remainingBalance: debit.remainingBalance };
}

/**
 * Deduct tokens for multiple items in a batch (e.g., multiple voice minutes).
 * This is more efficient than calling deductTokens in a loop.
 */
export async function deductTokensBatch(
  userId: string,
  items: Array<{ cost: number; category: TokenCategory; description: string; metadata?: Record<string, unknown> }>,
  supabaseOverride?: SupabaseClient
): Promise<DeductResult> {
  if (items.length === 0) {
    return { success: true, tokensDeducted: 0, remainingBalance: 0 };
  }

  const totalCost = items.reduce((sum, item) => sum + item.cost, 0);
  const supabase = supabaseOverride || getSupabase();

  const debit = await debitBalance(supabase, userId, totalCost);
  if (!debit.success) {
    const error = debit.error === 'Insufficient token balance' ? 'Insufficient token balance for batch' : debit.error;
    console.error(`[token-utils] Batch deduction failed user=${userId} cost=${totalCost}: ${error}`);
    return { success: false, tokensDeducted: 0, remainingBalance: debit.remainingBalance, error };
  }

  // Log each transaction individually
  const transactions = items.map((item) => ({
    user_id: userId,
    amount: item.cost,
    type: 'debit' as const,
    category: item.category,
    description: item.description,
    metadata: item.metadata || {},
  }));

  const { error: txError } = await supabase
    .from('token_transactions')
    .insert(transactions);

  if (txError) {
    console.error('Failed to log batch token transactions:', txError.message);
  }

  return { success: true, tokensDeducted: totalCost, remainingBalance: debit.remainingBalance };
}
