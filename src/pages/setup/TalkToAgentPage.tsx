import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { PhoneOff, ArrowRight } from 'lucide-react';
import type { RetellWebClient } from 'retell-client-js-sdk';
import { supabase } from '../../lib/supabase';
import { FUNCTIONS_BASE } from '../../lib/api';
import { authedFetch } from '../../lib/authedFetch';
import { useIndustry } from '../../hooks/useIndustry';
import { useAuth } from '../../contexts/AuthContext';
import { VoicePoweredOrb } from '../../components/ui/voice-powered-orb';
import { SetupGradientBackground } from '../../components/setup/SetupGradientBackground';

const TEST_CALL_UNAVAILABLE = 'The test call is unavailable right now. You can test your agent from the dashboard later.';

type Phase = 'idle' | 'provisioning' | 'connecting' | 'live' | 'ended' | 'error';

const TalkToAgentPage: React.FC = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { lawFirm } = useIndustry();
  const [phase, setPhase] = useState<Phase>('idle');
  const [agentName, setAgentName] = useState('your agent');
  const [errorMessage, setErrorMessage] = useState('');
  const [callSeconds, setCallSeconds] = useState(0);
  const [isLive, setIsLive] = useState(false);

  const clientRef = useRef<RetellWebClient | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startedAtRef = useRef<number>(0);
  const pendingCall = useRef<AbortController | null>(null);
  const connectTimer = useRef<number | null>(null);

  useEffect(() => {
    document.title = 'Meet your agent — Boltcall';
  }, []);

  const cleanup = useCallback(() => {
    pendingCall.current?.abort();
    pendingCall.current = null;
    if (connectTimer.current !== null) window.clearTimeout(connectTimer.current);
    connectTimer.current = null;
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    const client = clientRef.current;
    clientRef.current = null;
    if (client) {
      try { client.stopCall(); } catch { /* ignore */ }
    }
  }, []);

  useEffect(() => () => cleanup(), [cleanup]);

  const startCall = useCallback(async () => {
    if (!user?.id) {
      setPhase('error');
      setErrorMessage('You need to be signed in to meet your agent.');
      return;
    }

    if (pendingCall.current) return;
    const controller = new AbortController();
    pendingCall.current = controller;
    setPhase('provisioning');
    setErrorMessage('');
    setCallSeconds(0);
    startedAtRef.current = 0;
    connectTimer.current = window.setTimeout(() => {
      cleanup();
      setPhase('error');
      setErrorMessage('The call took too long to connect. Try again or continue to setup.');
    }, 30_000);

    try {
      // Find the inbound agent for this user — most recent
      const { data: agents, error: agentErr } = await supabase
        .from('agents')
        .select('id, retell_agent_id, name, agent_type, workspace_id, created_at')
        .eq('user_id', user.id)
        .or('agent_type.eq.inbound,agent_type.eq.ai_receptionist')
        .not('retell_agent_id', 'is', null)
        .order('created_at', { ascending: false })
        .limit(1);

      if (controller.signal.aborted) return;
      if (agentErr) throw new Error(agentErr.message);
      const agent = agents?.[0];
      if (!agent?.retell_agent_id) {
        throw new Error('Your agent is still being prepared. Please try again in a moment.');
      }

      if (agent.name) setAgentName(agent.name);

      setPhase('connecting');

      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Your browser needs microphone support to speak with your agent.');
      }

      // Pre-prompt mic permission — gives a clean error path before SDK call
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach((t) => t.stop());
      } catch {
        throw new Error('Microphone access is required to speak with your agent.');
      }

      if (controller.signal.aborted) return;

      // Create web call session via Netlify function
      const response = await authedFetch(`${FUNCTIONS_BASE}/retell-agents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'create_web_call', agent_id: agent.retell_agent_id }),
        signal: controller.signal,
      });
      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(err.details || err.error || 'Failed to start the call.');
      }
      const { access_token } = await response.json();
      if (typeof access_token !== 'string' || access_token.length === 0) {
        throw new Error('Retell did not return a web-call access token.');
      }

      const { RetellWebClient } = await import('retell-client-js-sdk');
      if (controller.signal.aborted) return;
      const client = new RetellWebClient();
      clientRef.current = client;

      client.on('call_started', () => {
        if (controller.signal.aborted) return;
        if (connectTimer.current !== null) window.clearTimeout(connectTimer.current);
        connectTimer.current = null;
        setPhase('live');
        setIsLive(true);
        startedAtRef.current = Date.now();
        timerRef.current = setInterval(() => {
          setCallSeconds(Math.floor((Date.now() - startedAtRef.current) / 1000));
        }, 1000);
      });

      client.on('call_ended', () => {
        if (controller.signal.aborted) return;
        const connected = startedAtRef.current > 0;
        cleanup();
        setIsLive(false);
        setPhase(connected ? 'ended' : 'error');
        if (!connected) {
          setErrorMessage('The call ended before it connected. Try again.');
          return;
        }
        void (async () => {
          const { error } = await supabase.from('agent_test_runs').insert({
            agent_id: agent.retell_agent_id,
            user_id: user.id,
            test_type: 'manual',
            scenarios_total: 0,
            results: [],
            trigger_source: 'onboarding',
            status: 'completed',
          });
          if (error) console.error('Could not record onboarding test call:', error);
        })().catch((error) => console.error('Could not record onboarding test call:', error));
      });

      client.on('error', (err: unknown) => {
        if (controller.signal.aborted) return;
        console.error('Retell call error:', err);
        cleanup();
        setIsLive(false);
        setPhase('error');
        setErrorMessage('Something went wrong during the call.');
      });

      await client.startCall({ accessToken: access_token });
      if (controller.signal.aborted) client.stopCall();
    } catch (err: unknown) {
      if (controller.signal.aborted) return;
      console.error('Talk-to-agent start failed:', err);
      cleanup();
      setPhase('error');
      const rawMsg = err instanceof Error ? err.message : '';
      const isBillingError = /402|payment overdue|service stopped/i.test(rawMsg);
      setErrorMessage(
        isBillingError
          ? TEST_CALL_UNAVAILABLE
          : rawMsg || 'Could not start the call.',
      );
    }
  }, [user?.id, cleanup]);

  const handleEnd = () => {
    if (clientRef.current) {
      try { clientRef.current.stopCall(); } catch { /* ignore */ }
    }
    // call_ended handler will fire and transition to 'ended'
  };

  const handleEnterDashboard = () => {
    cleanup();
    navigate('/dashboard?setupCompleted=true', { replace: true });
  };

  const formatTime = (s: number) =>
    `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

  const captionByPhase: Record<Phase, string> = {
    idle: "We'll ask for mic access once you start the call.",
    provisioning: 'Waking your agent up...',
    connecting: 'Connecting...',
    live: '',
    ended: 'Test call complete. Connect a lead source to start receiving real inquiries.',
    error: errorMessage || 'Something went wrong.',
  };

  return (
    <div className="fixed inset-0 isolate z-[9999] flex flex-col items-center overflow-y-auto bg-white">
      <SetupGradientBackground />

      {/* pt-28 clears the logo (SetupGradientBackground renders it at top-8/top-10);
          overflow-y-auto on the container lets short viewports scroll instead of
          the content overlapping the logo. */}
      <div className="relative z-10 flex flex-col items-center px-6 pt-28 pb-10 text-center">
        {/* Heading */}
        <AnimatePresence mode="wait">
          <motion.div
            key={phase === 'live' ? 'live' : phase === 'ended' ? 'ended' : 'pre'}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.4 }}
            className="mb-8"
          >
            {phase === 'live' && (
              <h1 className="text-2xl sm:text-3xl font-bold text-white">
                Meet {agentName}.
              </h1>
            )}
            {phase !== 'live' && phase !== 'ended' && (
              <h1 className="text-2xl sm:text-3xl font-bold text-white">
                {phase === 'error' && errorMessage === TEST_CALL_UNAVAILABLE ? 'Your agent is set up' : 'Your agent is almost ready'}
              </h1>
            )}
            {phase === 'ended' && (
              <h1 className="text-2xl sm:text-3xl font-bold text-white">
                That's your agent.
              </h1>
            )}
          </motion.div>
        </AnimatePresence>

        {/* Orb */}
        <div className="w-[300px] h-[300px]">
          <VoicePoweredOrb
            enableVoiceControl={isLive}
            className="rounded-full overflow-hidden"
          />
        </div>

        {/* Live indicator + timer */}
        <AnimatePresence>
          {phase === 'live' && (
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="mt-6 flex items-center gap-2 text-sm font-medium text-white/80"
            >
              <span className="inline-block w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
              <span>Live</span>
              <span className="text-white/40">·</span>
              <span className="tabular-nums">{formatTime(callSeconds)}</span>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Caption for non-live phases */}
        <AnimatePresence>
          {phase !== 'live' && (
            <motion.p
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.3 }}
              className="mt-6 text-sm text-white/70 max-w-md"
            >
              {captionByPhase[phase]}
            </motion.p>
          )}
        </AnimatePresence>

        {phase === 'idle' && lawFirm && (
          <p className="max-w-md px-4 text-center text-sm text-white/80">
            Try a fictional new client with a hearing tomorrow. Listen for a conflict check and ask how the firm will receive the urgent intake.
          </p>
        )}

        {/* Action buttons */}
        <div className="mt-10 flex flex-col items-center gap-4 min-h-[80px]">
          {phase === 'idle' && (
            <motion.button
              type="button"
              onClick={startCall}
              whileHover={{ scale: 1.04 }}
              whileTap={{ scale: 0.96 }}
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              className="flex items-center gap-2 px-8 py-3 rounded-full bg-blue-600 text-white font-semibold shadow-lg shadow-blue-500/30 hover:bg-blue-700 transition-colors"
            >
              Start test call
            </motion.button>
          )}

          {phase === 'live' && (
            <motion.button
              type="button"
              onClick={handleEnd}
              whileHover={{ scale: 1.04 }}
              whileTap={{ scale: 0.96 }}
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              className="flex items-center gap-2 px-6 py-3 rounded-full bg-rose-500 text-white font-semibold shadow-lg shadow-rose-500/30 hover:bg-rose-600 transition-colors"
            >
              <PhoneOff className="w-4 h-4" />
              End call
            </motion.button>
          )}

          {phase === 'ended' && (
            <motion.button
              type="button"
              onClick={handleEnterDashboard}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              whileHover={{ scale: 1.04 }}
              whileTap={{ scale: 0.96 }}
              className="flex items-center gap-2 px-8 py-3 rounded-full bg-blue-600 text-white font-semibold shadow-lg shadow-blue-500/30 hover:bg-blue-700 transition-colors"
            >
              Enter dashboard
              <ArrowRight className="w-4 h-4" />
            </motion.button>
          )}

          {phase === 'error' && (
            <div className="flex flex-col items-center gap-3">
              <button
                type="button"
                onClick={startCall}
                className="px-6 py-2.5 rounded-full bg-slate-900 text-white font-medium hover:bg-slate-800 transition-colors"
              >
                Try again
              </button>
            </div>
          )}
        </div>

        {phase === 'ended' && (
          <Link className="mt-4 text-blue-700 underline" to="/setup/verify-source">Connect and verify a lead source</Link>
        )}

        {/* Skip link — always available except in ended state (uses enter dashboard) */}
        {phase !== 'ended' && (
          <motion.button
            type="button"
            onClick={handleEnterDashboard}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.8 }}
            className="mt-8 text-sm text-white/60 hover:text-white underline-offset-4 hover:underline transition-colors"
          >
            Skip &amp; enter dashboard →
          </motion.button>
        )}
      </div>
    </div>
  );
};

export default TalkToAgentPage;
