import { Handler, schedule } from '@netlify/functions';
import { getServiceSupabase } from './_shared/token-utils';
import { getValidAccessToken, shouldSkipSender, type EmailAccount } from './_shared/email-token-refresh';
import { authorizeRunner } from './_shared/agency-runner-auth';
import { alertOwner, notifyError } from './_shared/notify';
import { appendChatMessage } from './_shared/chats-sync';
import { ensureWorkspaceForUser } from './_shared/setup-workspace';

/**
 * Email Inbox Poller — Cron function that runs every 3 minutes.
 *
 * For each active email_account:
 *   1. Refreshes access token if needed
 *   2. Fetches new messages via Gmail History API or Outlook Delta API
 *   3. Matches senders to leads table (creates new leads if no match)
 *   4. Stores threads + messages in Supabase
 *   5. Triggers AI draft generation for new inbound messages
 *
 * Processes max 20 accounts per invocation to stay within Netlify 10s timeout.
 */

const MAX_ACCOUNTS_PER_RUN = 20;
const MAX_MESSAGES_PER_ACCOUNT = 20;
const TIMEOUT_BUFFER_MS = 8000; // Stop processing at 8s to leave buffer

interface GmailMessage {
  id: string;
  threadId: string;
  payload: {
    headers: Array<{ name: string; value: string }>;
    body?: { data?: string };
    parts?: Array<{ mimeType: string; body?: { data?: string } }>;
  };
  internalDate: string;
  snippet: string;
}

// ─── Gmail Functions ────────────────────────────────────────────────────

async function pollGmailAccount(account: EmailAccount, accessToken: string, supabase: any): Promise<number> {
  let messagesProcessed = 0;

  if (!account.sync_cursor) {
    // First sync: fetch recent inbox messages
    messagesProcessed = await gmailInitialSync(account, accessToken, supabase);
  } else {
    // Incremental sync via history API
    messagesProcessed = await gmailIncrementalSync(account, accessToken, supabase);
  }

  return messagesProcessed;
}

/** Trying this email again cannot help, so it must not hold up the ones after it. */
class PermanentError extends Error {}

/** Postgres class 22 (bad data) and 23 (constraint) fail the same way every time. */
function saveError(what: string, error: { code?: string; message: string } | null): Error {
  const message = `${what} not saved: ${error?.message}`;
  return /^2[23]/.test(error?.code || '') ? new PermanentError(message) : new Error(message);
}

/**
 * Runs every message, then throws if any should be tried again. The caller moves the
 * sync cursor only after this returns, so the next poll fetches those again.
 */
async function processAll<T>(supabase: any, account: EmailAccount, items: Iterable<T>, processOne: (item: T) => Promise<boolean>): Promise<number> {
  let processed = 0;
  const errors: string[] = [];
  const skipped: string[] = [];
  for (const item of items) {
    try {
      if (await processOne(item)) processed++;
    } catch (err) {
      (err instanceof PermanentError ? skipped : errors).push((err as Error).message);
    }
  }
  if (errors.length) throw new Error(`${errors.length} email(s) not saved, will retry: ${errors[0]}`);
  // Reported only once the batch is done, or every retry of it would report them again.
  if (skipped.length) {
    await notifyError('email-inbox-poller: email skipped, it can never be saved', skipped.join('; '), { accountId: account.id, userId: account.user_id });
    await alertOwner(supabase, account.user_id, `${skipped.length} email(s) in ${account.email_address} could not be read`, [
      'Boltcall could not read or save them, so they were not answered.',
      'Please check your inbox for recent emails without a reply.',
    ], { urgent: true });
  }
  return processed;
}

async function gmailInitialSync(account: EmailAccount, accessToken: string, supabase: any): Promise<number> {
  // Read the cursor before the list, so mail that arrives while we work is in the next sync.
  const profileRes = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!profileRes.ok) throw new Error(`Gmail profile failed: ${profileRes.status}`);
  const { historyId } = await profileRes.json();

  // Fetch recent inbox messages (last 7 days)
  const listRes = await fetch(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages?q=is:inbox+newer_than:7d&maxResults=${MAX_MESSAGES_PER_ACCOUNT}`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );

  if (!listRes.ok) {
    throw new Error(`Gmail list failed: ${listRes.status} ${await listRes.text()}`);
  }

  const listData = await listRes.json();
  const messageIds: Array<{ id: string; threadId: string }> = listData.messages || [];

  const processed = await processAll(supabase, account, messageIds, (msg) => processGmailMessage(account, accessToken, msg.id, supabase));

  await supabase
    .from('email_accounts')
    .update({ sync_cursor: historyId, last_synced_at: new Date().toISOString() })
    .eq('id', account.id);

  return processed;
}

async function gmailIncrementalSync(account: EmailAccount, accessToken: string, supabase: any): Promise<number> {
  let mailboxHistoryId: string | undefined;
  let pageToken = '';
  let processed = 0;

  // One small page at a time, saving the position after each, so a backlog too big
  // for one run still moves forward.
  do {
    const historyRes = await fetch(
      `https://gmail.googleapis.com/gmail/v1/users/me/history?startHistoryId=${account.sync_cursor}&historyTypes=messageAdded&labelId=INBOX&maxResults=${MAX_MESSAGES_PER_ACCOUNT}${pageToken && `&pageToken=${encodeURIComponent(pageToken)}`}`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );

    if (!historyRes.ok) {
      const errText = await historyRes.text();
      // historyId too old — fall back to initial sync
      if (historyRes.status === 404) {
        console.log(`History expired for ${account.email_address}, doing initial sync`);
        await supabase.from('email_accounts').update({ sync_cursor: null }).eq('id', account.id);
        return gmailInitialSync(account, accessToken, supabase);
      }
      throw new Error(`Gmail history failed: ${historyRes.status} ${errText}`);
    }

    const historyData = await historyRes.json();
    mailboxHistoryId ??= historyData.historyId;

    // Extract unique message IDs from history records
    const records = historyData.history || [];
    const messageIds = new Set<string>();
    for (const record of records) {
      for (const added of record.messagesAdded || []) {
        messageIds.add(added.message.id);
      }
    }
    processed += await processAll(supabase, account, messageIds, (id) => processGmailMessage(account, accessToken, id, supabase));
    pageToken = historyData.nextPageToken || '';

    // The response's historyId is the whole mailbox's position, so it is only safe after
    // the last page. Until then use the last record's id: records come oldest first, and
    // the next sync returns what comes after it.
    const cursor = pageToken ? records.at(-1)?.id : mailboxHistoryId;
    if (cursor) {
      await supabase
        .from('email_accounts')
        .update({ sync_cursor: cursor, last_synced_at: new Date().toISOString() })
        .eq('id', account.id);
    }
  } while (pageToken);

  return processed;
}

async function processGmailMessage(account: EmailAccount, accessToken: string, messageId: string, supabase: any): Promise<boolean> {
  // Fetch full message
  const msgRes = await fetch(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages/${messageId}?format=full`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );

  if (msgRes.status === 404) return false; // deleted before we got to it
  if (!msgRes.ok) {
    // Access, quota and timeout errors pass. Any other 4xx is about this one message.
    const permanent = msgRes.status < 500 && ![401, 403, 408, 429].includes(msgRes.status);
    throw new (permanent ? PermanentError : Error)(`Gmail message ${messageId} fetch failed: ${msgRes.status}`);
  }
  const msg: GmailMessage = await msgRes.json();

  // Extract headers
  const getHeader = (name: string) => msg.payload.headers.find(h => h.name.toLowerCase() === name.toLowerCase())?.value || '';
  const from = getHeader('From');
  const to = getHeader('To');
  const subject = getHeader('Subject');
  const date = getHeader('Date');

  // Parse sender email from "Name <email>" format
  const fromEmail = extractEmail(from);
  const fromName = extractName(from);

  // Skip if it's from the account owner (outbound)
  if (fromEmail.toLowerCase() === account.email_address.toLowerCase()) {
    return false;
  }

  // Skip newsletters, noreply, etc.
  if (shouldSkipSender(fromEmail, account.settings.excluded_senders)) {
    return false;
  }

  // Extract body text
  const bodyText = extractGmailBody(msg);

  // Parse to addresses
  const toAddresses = to.split(',').map(t => extractEmail(t.trim())).filter(Boolean);

  return await storeMessage(supabase, account, {
    providerThreadId: msg.threadId,
    providerMessageId: msg.id,
    fromAddress: fromEmail,
    fromName,
    toAddresses,
    subject,
    bodyText,
    receivedAt: new Date(parseInt(msg.internalDate)).toISOString(),
  });
}

function extractGmailBody(msg: GmailMessage): string {
  // Try to find text/plain part
  if (msg.payload.parts) {
    const textPart = msg.payload.parts.find(p => p.mimeType === 'text/plain');
    if (textPart?.body?.data) {
      return Buffer.from(textPart.body.data, 'base64url').toString('utf-8');
    }
    // Fall back to text/html
    const htmlPart = msg.payload.parts.find(p => p.mimeType === 'text/html');
    if (htmlPart?.body?.data) {
      const html = Buffer.from(htmlPart.body.data, 'base64url').toString('utf-8');
      return stripHtml(html);
    }
  }

  // Simple message body
  if (msg.payload.body?.data) {
    return Buffer.from(msg.payload.body.data, 'base64url').toString('utf-8');
  }

  return msg.snippet || '';
}

// ─── Outlook Functions ──────────────────────────────────────────────────

async function pollOutlookAccount(account: EmailAccount, accessToken: string, supabase: any): Promise<number> {
  let url: string;

  if (account.sync_cursor) {
    // Incremental sync via delta link
    url = account.sync_cursor;
  } else {
    // First sync: last 7 days
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    url = `https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$filter=receivedDateTime ge ${sevenDaysAgo}&$top=${MAX_MESSAGES_PER_ACCOUNT}&$select=id,conversationId,subject,from,toRecipients,ccRecipients,body,receivedDateTime`;
  }

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!res.ok) {
    const errText = await res.text();
    // Delta token expired — reset and do initial sync
    if (res.status === 410) {
      console.log(`Delta expired for ${account.email_address}, resetting`);
      await supabase.from('email_accounts').update({ sync_cursor: null }).eq('id', account.id);
      return pollOutlookAccount({ ...account, sync_cursor: null }, accessToken, supabase);
    }
    throw new Error(`Outlook fetch failed: ${res.status} ${errText}`);
  }

  const data = await res.json();
  const messages = data.value || [];

  const processed = await processAll(supabase, account, messages, async (msg: any) => {
    const fromEmail = msg.from?.emailAddress?.address || '';
    const fromName = msg.from?.emailAddress?.name || '';

    // Skip outbound
    if (fromEmail.toLowerCase() === account.email_address.toLowerCase()) return false;

    // Skip newsletters etc.
    if (shouldSkipSender(fromEmail, account.settings.excluded_senders)) return false;

    const toAddresses = (msg.toRecipients || []).map((r: any) => r.emailAddress?.address).filter(Boolean);
    const bodyText = msg.body?.contentType === 'text' ? msg.body.content : stripHtml(msg.body?.content || '');

    return storeMessage(supabase, account, {
      providerThreadId: msg.conversationId || msg.id,
      providerMessageId: msg.id,
      fromAddress: fromEmail,
      fromName,
      toAddresses,
      subject: msg.subject || '',
      bodyText,
      receivedAt: msg.receivedDateTime || new Date().toISOString(),
    });
  });

  // Store delta link for next sync
  const deltaLink = data['@odata.deltaLink'];
  const nextLink = data['@odata.nextLink'];
  const newCursor = deltaLink || nextLink || account.sync_cursor;

  await supabase
    .from('email_accounts')
    .update({ sync_cursor: newCursor, last_synced_at: new Date().toISOString() })
    .eq('id', account.id);

  return processed;
}

// ─── Shared Functions ───────────────────────────────────────────────────

interface ParsedMessage {
  providerThreadId: string;
  providerMessageId: string;
  fromAddress: string;
  fromName: string;
  toAddresses: string[];
  subject: string;
  bodyText: string;
  receivedAt: string;
}

async function storeMessage(supabase: any, account: EmailAccount, msg: ParsedMessage): Promise<boolean> {
  // The daily cap limits AI replies. The email itself is always saved.
  const { data: dailyCount } = await supabase.rpc('get_email_daily_count', { p_account_id: account.id });
  const overCap = Boolean(dailyCount && dailyCount >= account.settings.daily_cap);

  // A retried batch brings back messages we already have. One that just came in and
  // never got its draft (we were cut off) still needs it.
  const { data: seen, error: seenError } = await supabase
    .from('email_messages')
    .select('thread_id, ai_draft_status')
    .eq('user_id', account.user_id)
    .eq('provider_message_id', msg.providerMessageId)
    .limit(1)
    .maybeSingle();
  if (seenError) throw new Error(`Message lookup failed: ${seenError.message}`);
  const justArrived = Date.now() - Date.parse(msg.receivedAt) < 60 * 60 * 1000;
  if (seen && !seen.ai_draft_status && justArrived && !overCap) await triggerDraft(account, seen.thread_id);
  if (seen) return false;

  // Match sender to leads table
  let leadId: string | null = null;
  const { data: existingLead } = await supabase
    .from('leads')
    .select('id')
    .eq('email', msg.fromAddress)
    .eq('user_id', account.user_id)
    .maybeSingle();

  if (existingLead) {
    leadId = existingLead.id;
  } else {
    // Create new lead
    const nameParts = (msg.fromName || msg.fromAddress.split('@')[0]).split(' ');
    const { data: newLead, error: leadError } = await supabase
      .from('leads')
      .insert({
        user_id: account.user_id,
        first_name: nameParts[0] || msg.fromAddress.split('@')[0],
        last_name: nameParts.slice(1).join(' ') || '',
        email: msg.fromAddress,
        source: 'email',
        status: 'new',
        created_at: new Date().toISOString(),
      })
      .select('id')
      .single();

    if (leadError) await notifyError('email-inbox-poller: lead not created', leadError.message, { userId: account.user_id });
    leadId = newLead?.id || null;
  }

  // Upsert thread
  const { data: thread, error: threadError } = await supabase
    .from('email_threads')
    .upsert(
      {
        email_account_id: account.id,
        user_id: account.user_id,
        lead_id: leadId,
        provider_thread_id: msg.providerThreadId,
        subject: msg.subject,
        sender_email: msg.fromAddress,
        sender_name: msg.fromName,
        last_message_at: msg.receivedAt,
        status: 'open',
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'email_account_id,provider_thread_id' }
    )
    .select('id, message_count')
    .single();

  if (threadError || !thread) {
    throw saveError('Thread', threadError);
  }

  // Insert message (ON CONFLICT DO NOTHING via unique index)
  const { error: msgError } = await supabase
    .from('email_messages')
    .upsert(
      {
        thread_id: thread.id,
        user_id: account.user_id,
        provider_message_id: msg.providerMessageId,
        direction: 'inbound',
        from_address: msg.fromAddress,
        to_addresses: msg.toAddresses,
        subject: msg.subject,
        // Cap at 50K chars. Postgres refuses NUL, which would fail this email on every retry.
        body_text: msg.bodyText.replaceAll('\0', '').substring(0, 50000),
        received_at: msg.receivedAt,
      },
      { onConflict: 'thread_id,provider_message_id', ignoreDuplicates: true }
    );

  if (msgError) {
    throw saveError('Message', msgError);
  }

  // Update thread message count
  await supabase
    .from('email_threads')
    .update({ message_count: (thread.message_count || 0) + 1 })
    .eq('id', thread.id);

  // Dual-write into `chats` so the unified inbox (V2MessagesPage) shows
  // live email threads instead of the empty state.
  try {
    const workspace = await ensureWorkspaceForUser<{ id: string }>(account.user_id, 'id');
    await appendChatMessage(supabase, {
      userId: account.user_id,
      workspaceId: workspace?.id || null,
      sessionId: thread.id,
      source: 'email',
      leadId,
      customerName: msg.fromName || null,
      customerEmail: msg.fromAddress,
      sender: 'customer',
      content: msg.bodyText.replaceAll('\0', '').slice(0, 2000),
    });
  } catch (chatSyncErr) {
    console.error('[email-inbox-poller] chats dual-write failed:', chatSyncErr);
  }

  if (!overCap) {
    await triggerDraft(account, thread.id);
  } else if (dailyCount === account.settings.daily_cap && account.settings.auto_send) {
    // The first email over the cap, so once a day.
    await alertOwner(supabase, account.user_id, 'Boltcall stopped answering emails for today', [
      `${account.email_address} reached your limit of ${account.settings.daily_cap} emails a day, so the AI is not replying to new ones.`,
      `First email without a reply: ${msg.fromAddress}, "${msg.subject}"`,
      'Reply yourself, or raise the limit: https://boltcall.org/dashboard/email',
    ], { urgent: true });
  }

  return true;
}

/** Asks the AI responder for a draft. It tells the owner itself when it cannot answer. */
async function triggerDraft(account: EmailAccount, threadId: string): Promise<void> {
  try {
    const baseUrl = process.env.URL || process.env.DEPLOY_URL || 'https://boltcall.org';
    const res = await fetch(`${baseUrl}/.netlify/functions/email-ai-responder`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(process.env.CRON_SECRET ? { 'x-cron-secret': process.env.CRON_SECRET } : {}),
      },
      body: JSON.stringify({
        threadId,
        userId: account.user_id,
        accountId: account.id,
        action: 'generate',
      }),
    });
    if (!res.ok) await notifyError('email-inbox-poller: AI responder refused the email', `HTTP ${res.status}`, { threadId, userId: account.user_id });
  } catch (err) {
    await notifyError('email-inbox-poller: AI responder not reached', err, { threadId, userId: account.user_id });
  }
}

// ─── Utilities ──────────────────────────────────────────────────────────

function extractEmail(str: string): string {
  const match = str.match(/<([^>]+)>/);
  return match ? match[1] : str.trim();
}

function extractName(str: string): string {
  const match = str.match(/^"?([^"<]+)"?\s*</);
  return match ? match[1].trim() : '';
}

function stripHtml(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<\/div>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ─── Main Handler ───────────────────────────────────────────────────────

const emailPoller: Handler = async (event) => {
  const authz = await authorizeRunner(event);
  if (!authz.ok) {
    return { statusCode: authz.status, body: JSON.stringify({ error: authz.message }) };
  }

  const startTime = Date.now();
  const supabase = getServiceSupabase();

  // Fetch active accounts, oldest-polled first
  const { data: accounts, error } = await supabase
    .from('email_accounts')
    .select('*')
    .eq('is_active', true)
    .order('last_synced_at', { ascending: true, nullsFirst: true })
    .limit(MAX_ACCOUNTS_PER_RUN);

  if (error) await notifyError('email-inbox-poller: could not list inboxes', error.message);
  if (error || !accounts || accounts.length === 0) {
    return {
      statusCode: 200,
      body: JSON.stringify({ message: 'No active email accounts to poll', error: error?.message }),
    };
  }

  let totalProcessed = 0;
  let accountsPolled = 0;

  for (const account of accounts as EmailAccount[]) {
    // Check timeout buffer
    if (Date.now() - startTime > TIMEOUT_BUFFER_MS) {
      console.log(`Timeout buffer reached after ${accountsPolled} accounts`);
      break;
    }

    try {
      const accessToken = await getValidAccessToken(account, supabase);
      let processed = 0;

      if (account.provider === 'gmail') {
        processed = await pollGmailAccount(account, accessToken, supabase);
      } else {
        processed = await pollOutlookAccount(account, accessToken, supabase);
      }

      totalProcessed += processed;
      accountsPolled++;
    } catch (err) {
      console.error(`Failed to poll ${account.provider} account ${account.email_address}:`, err);
      await notifyError('email-inbox-poller: inbox not read', err, { accountId: account.id, userId: account.user_id });
      // Update last_synced_at to avoid retrying immediately
      await supabase
        .from('email_accounts')
        .update({ last_synced_at: new Date().toISOString() })
        .eq('id', account.id);
    }
  }

  return {
    statusCode: 200,
    body: JSON.stringify({
      accountsPolled,
      totalProcessed,
      durationMs: Date.now() - startTime,
    }),
  };
};

// Run every 3 minutes
const handler = schedule('*/3 * * * *', emailPoller);
export const testHandler = handler;
export default handler;
