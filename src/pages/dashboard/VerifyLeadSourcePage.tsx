import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useIndustry } from '../../hooks/useIndustry';
import { FUNCTIONS_BASE } from '../../lib/api';
import { authedFetch } from '../../lib/authedFetch';
import { normalizeSetupTransferNumber } from '../../lib/setup/onboarding';

export default function VerifyLeadSourcePage() {
  const { lawFirm } = useIndustry();
  const [params, setParams] = useSearchParams();
  const source = params.get('source') === 'form' ? 'form' : 'phone';
  const [startedAt, setStartedAt] = useState('');
  const [contact, setContact] = useState('');
  const [status, setStatus] = useState<'waiting' | 'received' | 'verified'>('waiting');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  function reset() {
    setStartedAt('');
    setContact('');
    setStatus('waiting');
    setMessage('');
    setConfirmed(false);
  }

  async function check() {
    if (busy) return;
    const value = source === 'phone' ? normalizeSetupTransferNumber(contact) : contact.trim();
    if (!value) {
      setMessage(source === 'phone' ? 'Enter the caller number with its country code.' : 'Enter the email used in the test.');
      return;
    }
    setMessage('');
    setBusy(true);
    try {
      const response = await authedFetch(`${FUNCTIONS_BASE}/onboarding-verify-source`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source, contact: value, startedAt, confirmed }),
        signal: AbortSignal.timeout(12_000),
      });
      const result = await response.json();
      if (!response.ok) {
        setMessage(result.error || 'Verification is unavailable. Try again.');
        return;
      }
      setStatus(result.status);
      setMessage(result.message || '');
    } catch {
      setMessage('We could not check the test. Try again in a moment.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-xl space-y-5 p-5 sm:p-8">
      <h1 className="text-2xl font-semibold">Verify a lead source</h1>
      <label className="block">
        <span className="block text-sm font-medium">Lead source</span>
        <select className="mt-1 rounded-lg border bg-transparent p-2" value={source} disabled={busy}
          onChange={(event) => { reset(); setParams({ source: event.target.value }, { replace: true }); }}>
          <option value="phone">Your business phone</option>
          <option value="form">Your website form</option>
        </select>
      </label>

      {source === 'phone' ? (
        <p>Set up call forwarding to your Boltcall number. <Link className="underline" to="/dashboard/your-ai/phone">Open phone settings</Link></p>
      ) : (
        <p>Connect the form on your published site. <Link className="underline" to="/dashboard/website-instant-response">Open website form setup</Link></p>
      )}

      {status === 'verified' ? (
        <div role="status" className="rounded-lg border p-4">
          <p className="font-semibold">{source === 'phone' ? 'Phone source verified' : 'Website form verified'}</p>
          <p>Boltcall recorded the completed test call and your confirmation of the intake handoff.</p>
          <Link className="mt-3 inline-block underline" to="/dashboard">Back to dashboard</Link>
        </div>
      ) : !startedAt ? (
        <button type="button" className="rounded-lg bg-blue-700 px-4 py-2 text-white" onClick={() => setStartedAt(new Date().toISOString())}>
          Start verification
        </button>
      ) : (
        <div className="space-y-4 rounded-lg border p-4">
          <p>{source === 'phone'
            ? 'Call your published business number from another phone. Let it ring through to Boltcall. Complete the intake, then hang up.'
            : 'Submit the published form with an email and phone you control. Answer the Boltcall callback and complete the intake.'}</p>
          <p className="text-sm">Stay on the test call for at least 10 seconds so Boltcall can record it.</p>
          {lawFirm && <p className="text-sm">Use fictional names for a conflict check and mention a hearing tomorrow. Check the summary and urgency with the person who should receive that intake.</p>}
          <label className="block text-sm font-medium">
            {source === 'phone' ? 'Number you called from' : 'Email you submitted'}
            <input className="mt-1 block w-full rounded-lg border bg-transparent p-2"
              type={source === 'phone' ? 'tel' : 'email'} value={contact} disabled={busy || status === 'received'}
              onChange={(event) => setContact(event.target.value)} />
          </label>
          {status === 'received' && (
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
              The test went through my published {source === 'phone' ? 'number' : 'form'}, and the intended recipient received the intake.
            </label>
          )}
          {message && <p role="status">{message}</p>}
          <div className="flex flex-wrap gap-4">
            <button type="button" className="rounded-lg bg-blue-700 px-4 py-2 text-white disabled:opacity-50"
              disabled={busy || (status === 'received' && !confirmed)} onClick={() => void check()}>
              {busy ? 'Checking…' : status === 'received' ? 'Confirm handoff' : 'Check test'}
            </button>
            <button type="button" className="underline" disabled={busy} onClick={reset}>Start over</button>
          </div>
        </div>
      )}
    </main>
  );
}
