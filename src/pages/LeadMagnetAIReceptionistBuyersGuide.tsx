import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Copy } from 'lucide-react';
import { updateMetaDescription } from '../lib/utils';

// URL is promised in LinkedIn posts (comment GUIDE). The guide is shown in full, no email gate.
// Each entry: [question, good answer, watch for].
const GROUPS = [
  {
    title: 'The call itself',
    questions: [
      ['Who or what answers at 7 PM, on weekends and on holidays?', "the same coverage at every hour you're paying for, in writing.", '"24/7" that turns into voicemail when it\'s busy.'],
      ['What happens when several people call at once?', 'a clear limit, and what the next caller hears once you reach it.', '"That never happens."'],
      ['What do you capture on every call?', 'a fixed list you can edit. At minimum: name, callback number, type of matter, any urgent date, and the names you need for a conflict check.', "a sample message you couldn't call back from."],
      ['What will you never say to a caller?', 'no legal advice, no opinion on the case, no promises about results, and no fees unless you approved the wording.', 'no written limits.'],
      ['Can you handle a caller who speaks Spanish, from hello to booking?', 'they run the whole demo call in Spanish.', '"We\'ll take a message and someone will call back."'],
    ],
  },
  {
    title: 'The handoff',
    questions: [
      ['Who owns the callback?', 'one named person at your firm for each new inquiry.', '"It goes to your shared inbox."'],
      ['How do you know that person has accepted it?', 'they have to confirm, and you can see when they did.', 'counting "email sent" as done.'],
      ['When does the backup step in?', 'a set number of minutes without a confirmation, then a named second person. Ask what happens if the backup misses it too.', 'no time limit.'],
      ['What counts as urgent, and what happens then?', 'your own list, such as an arrest, a custody issue or a court date in the next 48 hours, with an immediate alert.', 'every message treated the same.'],
      ['Can you book the consultation during the call?', 'they book a real open slot on your calendar while you watch.', '"We\'ll pass on their preferred time."'],
    ],
  },
  {
    title: 'The contract',
    questions: [
      ['What will I pay in a busy month?', 'the total for your real call volume, including overage, setup, and how spam and wrong numbers are billed.', 'a per-minute price with no example bill.'],
      ['What do I keep if I leave?', 'your phone number, call records and contacts, plus the notice period in writing.', 'a long lock-in, or a number they own.'],
    ],
  },
];

const QUESTIONS = GROUPS.flatMap((g) => g.questions);
const MUST_PASS = [6, 7, 8];

const SCORES = [
  ['10 to 12', 'Worth a trial. Test it yourself after hours in the first week.'],
  ['7 to 9', 'Get the missing answers in writing first.'],
  ['6 or less', "Don't sign yet."],
];

const VENDOR_MESSAGE =
  "Hi, we're comparing intake options for our law firm. Before a demo, please answer the 12 questions below. In the demo, I'd like you to run one after-hours call from a new client and show me who gets it, how they confirm it, and what happens if they don't.";

const verdict = (ticked: number[]) => {
  if (!MUST_PASS.every((n) => ticked.includes(n))) return "Don't sign yet until 6, 7 and 8 all score.";
  if (ticked.length >= 10) return SCORES[0][1];
  if (ticked.length >= 7) return SCORES[1][1];
  return SCORES[2][1];
};

const H2 = 'text-2xl font-bold tracking-tight text-gray-950';

const LeadMagnetAIReceptionistBuyersGuide = () => {
  const [ticked, setTicked] = useState<number[]>([]);
  const [copy, setCopy] = useState<'idle' | 'done' | 'failed'>('idle');

  useEffect(() => {
    document.title = '12 Questions to Ask Any Answering Service | Boltcall';
    updateMetaDescription(
      'Free guide for law firm owners: 12 questions to ask an answering service, call center or AI intake vendor before you pay. No email needed.'
    );
  }, []);

  const toggle = (n: number) =>
    setTicked((t) => (t.includes(n) ? t.filter((x) => x !== n) : [...t, n]));

  const copyMessage = async () => {
    const list = QUESTIONS.map(([q], i) => `${i + 1}. ${q}`).join('\n');
    try {
      await navigator.clipboard.writeText(`${VENDOR_MESSAGE}\n\n${list}`);
      setCopy('done');
    } catch {
      setCopy('failed');
    }
  };

  return (
    <div className="min-h-screen bg-white text-gray-600">
      <header className="bg-gradient-to-b from-blue-50 to-white px-4 pb-8 pt-8 sm:px-6 sm:pt-16">
        <div className="mx-auto max-w-2xl">
          <p className="mb-4 inline-block rounded-full border border-blue-100 bg-blue-50 px-3 py-1 text-xs font-semibold uppercase tracking-[0.18em] text-blue-700">
            Free guide for law firm owners
          </p>
          <h1 className="text-4xl font-bold tracking-tight text-gray-950 md:text-5xl">
            12 Questions Before You Pay for Any Answering Service
          </h1>
          <p className="mt-4 text-base leading-relaxed md:text-lg">
            For law firm owners comparing answering services, call centers or AI intake.
          </p>
          <p className="mt-4 leading-relaxed">
            Picking up the phone is the easy part. What matters is what happens to the caller afterwards. Ask these 12
            questions on the sales call, and ask the vendor to show you, not tell you.
          </p>
          <p className="mt-4 leading-relaxed text-gray-900">
            Full disclosure: I run Boltcall, which does this kind of work for law firms.{' '}
            <Link to="/book-a-call" className="text-blue-600 underline">Ask me the same 12.</Link>
          </p>
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-4 pb-16 sm:px-6">
        <h2 className={`mt-4 ${H2}`}>How to use it</h2>
        <ol className="mt-3 list-decimal space-y-2 pl-5 leading-relaxed">
          <li>Send the questions to each vendor before the demo.</li>
          <li>In the demo, have them run one after-hours call from a made-up new client.</li>
          <li>Give 1 point for each answer they can show you. "We can set that up" scores 0 until you see it.</li>
        </ol>

        {GROUPS.map((group) => (
          <div key={group.title} className="mt-10">
            <h2 className={H2}>{group.title}</h2>
            {group.questions.map((item) => {
              const n = QUESTIONS.indexOf(item) + 1;
              const [q, good, watch] = item;
              return (
                <div key={n} className="mt-4 rounded-xl border border-gray-200 p-4 shadow-sm sm:p-5">
                  <h3 className="text-lg font-semibold leading-snug text-gray-950">
                    {n}. {q}
                  </h3>
                  <p className="mt-3 leading-relaxed">
                    <strong className="font-semibold text-gray-900">Good answer:</strong> {good}
                  </p>
                  <p className="mt-2 leading-relaxed">
                    <strong className="font-semibold text-gray-900">Watch for:</strong> {watch}
                  </p>
                  <label className="mt-3 flex min-h-[44px] cursor-pointer touch-manipulation items-center gap-3 border-t border-gray-100 pt-3 text-sm font-medium text-gray-900">
                    <input
                      type="checkbox"
                      checked={ticked.includes(n)}
                      onChange={() => toggle(n)}
                      className="h-5 w-5 shrink-0 accent-blue-600"
                    />
                    They showed me (1 point)
                    <span className="sr-only"> for question {n}</span>
                  </label>
                </div>
              );
            })}
          </div>
        ))}

        <h2 className={`mt-10 ${H2}`}>Your score</h2>
        <table className="mt-3 w-full text-left">
          <thead>
            <tr className="border-b border-gray-200 text-sm text-gray-900">
              <th scope="col" className="py-2 pr-4 font-semibold">Points</th>
              <th scope="col" className="py-2 font-semibold">What to do</th>
            </tr>
          </thead>
          <tbody>
            {SCORES.map(([points, action]) => (
              <tr key={points} className="border-b border-gray-100 align-top">
                <td className="whitespace-nowrap py-3 pr-4 font-semibold tabular-nums text-gray-900">{points}</td>
                <td className="py-3">{action}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-4 leading-relaxed text-gray-900">
          <strong>One rule beats the score:</strong> if they can't answer question 6, 7 or 8, don't sign yet. Without an
          owner, you're paying for another inbox to check.
        </p>
        <p className="mt-2 text-sm">The score is my rule of thumb, not an industry standard.</p>

        <h2 className={`mt-10 ${H2}`}>Copy and paste this to a vendor</h2>
        <blockquote className="my-4 rounded-xl border border-gray-200 p-4 leading-relaxed text-gray-900">
          {VENDOR_MESSAGE}
        </blockquote>
        <button
          type="button"
          onClick={copyMessage}
          className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-blue-600 px-6 py-3 font-semibold text-white hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 sm:w-auto"
        >
          {copy === 'done' ? <Check className="h-5 w-5" aria-hidden /> : <Copy className="h-5 w-5" aria-hidden />}
          {copy === 'done' ? 'Copied' : 'Copy message + 12 questions'}
        </button>
        <p role="status" className="mt-2 text-sm">
          {copy === 'failed' && 'Copying is blocked in this browser. Press and hold the text to select it, or open this page in Safari or Chrome.'}
        </p>
      </main>

      {ticked.length > 0 && (
        <div className="sticky bottom-0 z-20 border-t border-gray-200 bg-white px-4 pt-3 shadow-lg pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <p role="status" className="mx-auto max-w-2xl text-sm text-gray-900">
            <strong className="tabular-nums">Score: {ticked.length} of 12.</strong> {verdict(ticked)}
          </p>
        </div>
      )}
    </div>
  );
};

export default LeadMagnetAIReceptionistBuyersGuide;
