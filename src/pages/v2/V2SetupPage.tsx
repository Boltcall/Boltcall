import React, { useEffect, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { updateMetaDescription } from '../../lib/utils';
import { useAuth } from '../../contexts/AuthContext';
import { readPendingAgentSetup } from '../../lib/setup/onboarding';
import { supabase } from '../../lib/supabase';
import { SetupGradientBackground } from '../../components/setup/SetupGradientBackground';
import V2SetupChat from '../../components/v2/V2SetupChat';

const HEBREW_TO_LATIN: Record<string, string> = {
  א: 'a',
  ב: 'b',
  ג: 'g',
  ד: 'd',
  ה: 'h',
  ו: 'o',
  ז: 'z',
  ח: 'ch',
  ט: 't',
  י: 'i',
  כ: 'k',
  ך: 'k',
  ל: 'l',
  מ: 'm',
  ם: 'm',
  נ: 'n',
  ן: 'n',
  ס: 's',
  ע: 'a',
  פ: 'p',
  ף: 'p',
  צ: 'tz',
  ץ: 'tz',
  ק: 'k',
  ר: 'r',
  ש: 'sh',
  ת: 't',
};

function formatWelcomeFirstName(name: string | null | undefined) {
  const firstName = name
    ?.trim()
    .split(/[\s,]+/u)
    .find(Boolean)
    ?.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');

  if (!firstName) return null;
  if (/[A-Za-z]/.test(firstName)) return firstName;
  if (!/[\u0590-\u05FF]/u.test(firstName)) return firstName;

  // ponytail: Hebrew-only transliteration for this English welcome; add more scripts only if real signups need them.
  const transliterated = Array.from(
    firstName.normalize('NFKD').replace(/[\u0591-\u05C7]/gu, ''),
  )
    .map((character) => HEBREW_TO_LATIN[character] ?? '')
    .join('');

  if (!transliterated) return firstName;

  return transliterated.charAt(0).toUpperCase() + transliterated.slice(1);
}

// Same key + signal ProtectedRoute already uses to gate /dashboard — reusing
// it here avoids a second DB round trip for a user who already passed that
// check this session, and keeps the two checks from disagreeing.
const SETUP_COMPLETE_KEY = 'boltcall_setup_complete';

const V2SetupPage: React.FC = () => {
  const { isAuthenticated, isLoading, user } = useAuth();
  const [params] = useSearchParams();
  const [showPrompting, setShowPrompting] = useState(false);
  // A firm that already finished setup shouldn't be able to re-open /setup
  // and restart onboarding. null = still checking.
  const [alreadySetUp, setAlreadySetUp] = useState<boolean | null>(null);
  const [checkFailed, setCheckFailed] = useState(false);
  const [checkAttempt, setCheckAttempt] = useState(0);
  // ponytail: auth.ts's User.name falls back to the email prefix
  // (auth.ts:39), which is wrong for a welcome greeting — intake@/info@
  // signups (common for law firms) would render "WELCOME TO BOLTCALL INTAKE".
  // Read the raw Supabase user_metadata name directly instead of trusting
  // the coerced `user.name`, and fall back to no name (F17).
  const [metadataName, setMetadataName] = useState<string | null>(null);
  const firstName = formatWelcomeFirstName(metadataName);
  const welcomeHeading = firstName
    ? `Welcome to Boltcall ${firstName}`
    : 'Welcome to Boltcall';

  useEffect(() => {
    document.title = 'Set Up Boltcall';
    updateMetaDescription('Set up Boltcall with an AI-guided onboarding flow.');
  }, []);

  useEffect(() => {
    if (!isAuthenticated) return;
    let cancelled = false;
    supabase.auth.getUser().then(({ data }) => {
      if (!cancelled) setMetadataName((data.user?.user_metadata?.name as string | undefined) ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated || !user?.id) return;
    setAlreadySetUp(null);
    setCheckFailed(false);
    let cancelled = false;
    const timeout = window.setTimeout(() => {
      cancelled = true;
      setCheckFailed(true);
    }, 12_000);
    supabase
      .from('workspaces')
      .select('setup_completed')
      .eq('user_id', user.id)
      .maybeSingle()
      .then(({ data, error }) => {
        window.clearTimeout(timeout);
        if (cancelled) return;
        if (error) {
          setCheckFailed(true);
          return;
        }
        if (data?.setup_completed) {
          localStorage.setItem(SETUP_COMPLETE_KEY, user.id);
          setAlreadySetUp(true);
        } else {
          setAlreadySetUp(false);
        }
      });
    return () => {
      window.clearTimeout(timeout);
      cancelled = true;
    };
  }, [checkAttempt, isAuthenticated, user?.id]);

  useEffect(() => {
    if (isLoading || !isAuthenticated) return;

    setShowPrompting(false);
    const welcomeTimer = window.setTimeout(() => setShowPrompting(true), 2300);

    return () => window.clearTimeout(welcomeTimer);
  }, [isAuthenticated, isLoading]);

  if (isLoading) {
    return <div className="min-h-screen bg-[#050507]" />;
  }

  if (!isAuthenticated) {
    return <Navigate to="/signup?redirect=%2Fsetup" replace />;
  }

  if (alreadySetUp === null) {
    return (
      <main className="grid min-h-screen place-content-center bg-[#050507] px-6 text-center text-white">
        {checkFailed ? (
          <div role="alert">
            <p>We couldn&rsquo;t check your setup. Your progress is saved.</p>
            <button className="mt-4 underline" onClick={() => setCheckAttempt((attempt) => attempt + 1)}>Try again</button>
          </div>
        ) : <p role="status">Checking your setup&hellip;</p>}
      </main>
    );
  }

  if (alreadySetUp) return <Navigate to="/dashboard" replace />;
  if (user?.id && !params.has('edit') && readPendingAgentSetup(user.id)) {
    return <Navigate to="/setup/loading" replace />;
  }

  return (
    <div className="dark relative isolate min-h-screen bg-[#050507] text-white">
      <style>
        {`
          @keyframes boltcallSetupWelcome {
            0% {
              opacity: 0;
              transform: translateY(18px) scale(0.96);
              filter: blur(14px);
              letter-spacing: 0.18em;
            }
            42% {
              opacity: 1;
              transform: translateY(0) scale(1);
              filter: blur(0);
              letter-spacing: 0.11em;
            }
            78% {
              opacity: 1;
              transform: translateY(0) scale(1);
              filter: blur(0);
            }
            100% {
              opacity: 0;
              transform: translateY(-10px) scale(0.985);
              filter: blur(8px);
            }
          }

          @keyframes boltcallSetupPromptIn {
            0% {
              opacity: 0;
              transform: translateY(18px);
              filter: blur(10px);
            }
            100% {
              opacity: 1;
              transform: translateY(0);
              filter: blur(0);
            }
          }
        `}
      </style>
      <SetupGradientBackground />
      <main className="mx-auto flex min-h-screen max-w-5xl items-start justify-center px-4 pb-12 pt-24 sm:items-center sm:px-6 sm:pb-6 sm:pt-28 lg:px-8">
        {!showPrompting ? (
          <h1
            className="relative z-10 text-center text-3xl font-black uppercase tracking-[0.1em] text-white sm:text-5xl lg:text-6xl"
            style={{ animation: 'boltcallSetupWelcome 2300ms cubic-bezier(0.22, 1, 0.36, 1) both' }}
          >
            {welcomeHeading}
          </h1>
        ) : (
          <section
            aria-label="Boltcall setup assistant"
            className="relative z-10 w-full max-w-3xl"
            style={{ animation: 'boltcallSetupPromptIn 800ms cubic-bezier(0.22, 1, 0.36, 1) both' }}
          >
            {user?.id && <V2SetupChat key={user.id} userId={user.id} />}
          </section>
        )}
      </main>
    </div>
  );
};

export default V2SetupPage;
