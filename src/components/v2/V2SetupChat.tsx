/**
 * V2 setup surface.
 *
 * Talks to /.netlify/functions/saas-v2-setup-conversation, setup-state, and
 * setup-finalize. The UI is intentionally not a chat shell: assistant prompts
 * render as plain text, and the active answer field sits directly underneath.
 */

import React, { useEffect, useRef, useState } from 'react';
import { useWebsiteIntel } from '../../pages/start/useWebsiteIntel';
import { useNavigate } from 'react-router-dom';
import { authedFetch } from '../../lib/authedFetch';
import { FUNCTIONS_BASE } from '../../lib/api';
import { normalizeSetupTransferNumber, savePendingAgentSetup, INDUSTRY_OPTIONS as INDUSTRY_SOURCE_OPTIONS, type PendingAgentSetup } from '../../lib/setup/onboarding';
import { cn } from '../../lib/utils';
import { Input } from '../ui/input';
import { recordTosAcceptance } from '../../lib/tosAcceptance';
import { reportHandledError } from '../../lib/errorReporting';
import { Check } from 'lucide-react';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  ts: string;
  toolNote?: string;
}

interface ExtractedDraft {
  businessName?: string;
  websiteUrl?: string;
  industry?: string;
  services?: Array<{ name: string; duration: number; price: number }>;
  faqs?: Array<{ question: string; answer: string }>;
  agentConfig?: { agentName?: string; voiceId?: string; transferNumber?: string };
  [k: string]: unknown;
}

interface TurnResponse {
  conversation_id: string;
  assistant_message: string;
  tool?: { name: string; summary?: string } | null;
  extracted: ExtractedDraft;
  wizard_step: string;
  ready_to_deploy: boolean;
  state_version?: number;
  latency_ms?: number;
  error?: string;
  recovery?: string;
}

const STORAGE_KEY = 'boltcall_v2_setup_conversation_id';
const OPENING_DRAFTS_KEY = 'boltcall_v2_setup_opening_drafts';

type OpeningDrafts = {
  step?: OpeningStep;
  termsAccepted?: boolean;
  voice?: (typeof VOICE_OPTIONS)[number]['id'];
  style?: (typeof AGENT_STYLE_OPTIONS)[number]['id'];
  practiceAreas?: string[];
  practiceAreaOther?: string;
  websiteReviewed?: string;
  services?: PendingAgentSetup['services'];
  faqs?: PendingAgentSetup['faqs'];
  ownerName?: string;
  country?: string;
  businessName?: string;
  website?: string;
  industry?: string;
  transferNumber?: string;
};

function readOpeningDrafts(key: string): OpeningDrafts {
  if (typeof window === 'undefined') return {};
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return typeof parsed === 'object' && parsed ? (parsed as OpeningDrafts) : {};
  } catch {
    return {};
  }
}

function writeOpeningDrafts(key: string, drafts: OpeningDrafts): void {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(key, JSON.stringify(drafts));
  } catch { /* quota / disabled — skip */ }
}

const SEED_GREETING =
  "I'll get your instant lead response system ready through a quick setup. First, tell me who owns this setup.";

const OPENING_STEP_PROMPTS: Record<OpeningStep, string> = {
  owner: SEED_GREETING,
  business: 'Great. Now tell me about the business we are setting up.',
  agent: 'Perfect. Now choose how your AI agent should sound and how it should handle new leads.',
  practiceAreas: 'Which practice areas do you handle? (optional)',
};

const VOICE_OPTIONS = [
  {
    id: '11labs-Grace',
    name: 'Grace',
    description: 'Warm and confident',
    previewUrl: 'https://retell-utils-public.s3.us-west-2.amazonaws.com/grace.mp3',
  },
  {
    id: '11labs-Nico',
    name: 'Nico',
    description: 'Direct and energetic',
    previewUrl: 'https://retell-utils-public.s3.us-west-2.amazonaws.com/11labs-pdBC2RxjF7wu7aBAu86E.mp3',
  },
  {
    id: 'retell-Leland',
    name: 'Leland',
    description: 'Polished and calm',
    previewUrl: 'https://retell-utils-public.s3.us-west-2.amazonaws.com/minimax-Leland.mp3',
  },
] as const;

const AGENT_STYLE_OPTIONS = [
  {
    id: 'friendly_concise',
    title: 'Friendly speed-to-lead',
    description: 'Greet fast, sound helpful, and move the lead toward booking.',
  },
  {
    id: 'confident_direct',
    title: 'Confident closer',
    description: 'Ask focused questions and drive toward a clear next step.',
  },
  {
    id: 'formal',
    title: 'Calm professional',
    description: 'Keep calls polished, patient, and reassuring.',
  },
] as const;

// Law firm should be easy to find (F10) — surfaced first, "Other" last so it
// is never the accidental default. Source of truth stays
// src/lib/setup/onboarding.ts; this only reorders for display.
const INDUSTRY_OPTIONS = [
  ...INDUSTRY_SOURCE_OPTIONS.filter((opt) => opt.value === 'law_firm'),
  ...INDUSTRY_SOURCE_OPTIONS.filter((opt) => opt.value !== 'law_firm' && opt.value !== 'other'),
  ...INDUSTRY_SOURCE_OPTIONS.filter((opt) => opt.value === 'other'),
];

const LAW_FIRM_NAME_PATTERN = /law|legal|attorney|esq\.?\b|pllc|llp/i;

// Law firms are the one industry where "what services do you offer" doesn't
// fit the wizard's generic services step — ask practice areas instead so the
// agent prompt/KB knows what the firm handles. Chip labels double as the
// service name written to setup.services (see submitOpeningStep).
const PRACTICE_AREA_OPTIONS = [
  'Personal injury',
  'Family law',
  'Criminal defense',
  'Immigration',
  'Estate planning',
  'Employment',
  'Business law',
  'Real estate',
  'Bankruptcy',
  'Other',
] as const;

// F3: free-text country silently drops the AI-disclosure/recording notice
// for anything but an exact ISO-2 code (see generate-agent-prompt.ts
// requiresAIDisclosure). Use ISO-2 codes as values so downstream matching
// works; get the code list + English names from the platform (Intl) instead
// of hand-maintaining ~195 country names, with a small fallback for engines
// without Intl.supportedValuesOf.
const FALLBACK_COUNTRY_CODES = [
  'US', 'CA', 'GB', 'IE', 'AU', 'NZ', 'IL', 'MX', 'ES', 'FR', 'DE', 'IT', 'NL', 'BE', 'CH',
  'AT', 'SE', 'NO', 'DK', 'FI', 'PT', 'PL', 'IN', 'SG', 'AE', 'ZA', 'BR', 'AR', 'CL', 'CO',
  'JP', 'KR', 'PH', 'NG', 'KE', 'PR',
] as const;

function buildCountryOptions(): Array<{ value: string; label: string }> {
  // ponytail: Intl.supportedValuesOf('region') isn't a valid argument at
  // runtime (throws RangeError) — no engine actually exposes 'region', so
  // this was always falling back anyway. Use the static list directly.
  const codes: string[] = [...FALLBACK_COUNTRY_CODES];

  let displayNames: Intl.DisplayNames | null = null;
  try {
    displayNames = new Intl.DisplayNames(['en'], { type: 'region' });
  } catch {
    displayNames = null;
  }

  const options = codes.map((code) => ({
    value: code,
    label: displayNames?.of(code) || code,
  }));
  options.sort((a, b) => a.label.localeCompare(b.label));

  const us = options.find((opt) => opt.value === 'US');
  return us ? [us, ...options.filter((opt) => opt.value !== 'US')] : options;
}

const COUNTRY_OPTIONS = buildCountryOptions();

type OpeningStep = 'owner' | 'business' | 'agent' | 'practiceAreas';

function genId() {
  return 'm_' + Math.random().toString(36).slice(2, 10);
}

const ASSISTANT_SPEAKING_MS = 1400;
const SETUP_BUTTON_BASE =
  'inline-flex h-11 items-center justify-center rounded-xl px-5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30 disabled:cursor-not-allowed disabled:opacity-45';
const SETUP_BUTTON_PRIMARY = `${SETUP_BUTTON_BASE} bg-white text-zinc-950 hover:bg-zinc-100`;
const SETUP_BUTTON_SECONDARY =
  `${SETUP_BUTTON_BASE} border border-white/14 bg-white/6 text-white hover:bg-white/10`;

function normalizeOptionalWebsite(rawValue: string) {
  const trimmed = rawValue.trim();
  if (!trimmed) return { value: '', error: null };

  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return { value: '', error: 'Enter a website URL that starts with http:// or https://.' };
    }
    return { value: url.toString().replace(/\/$/, ''), error: null };
  } catch {
    return { value: '', error: 'Enter a valid website URL, like boltcall.org.' };
  }
}

const V2SetupChat: React.FC<{ userId: string; onSpeakingChange?: (speaking: boolean) => void }> = ({
  userId,
  onSpeakingChange,
}) => {
  const navigate = useNavigate();
  const storageKey = `${STORAGE_KEY}:${userId}`;
  const draftsKey = `${OPENING_DRAFTS_KEY}:${userId}`;

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(
    typeof window !== 'undefined' ? sessionStorage.getItem(storageKey) : null,
  );
  const websiteIntel = useWebsiteIntel();
  const [restoredDrafts] = useState(() => readOpeningDrafts(draftsKey));
  const [openingStep, setOpeningStep] = useState<OpeningStep>(restoredDrafts.step ?? 'owner');
  const [isOpeningTransitioning, setIsOpeningTransitioning] = useState(false);
  const [ownerNameDraft, setOwnerNameDraft] = useState(restoredDrafts.ownerName || '');
  // Guard against a stale free-text draft (e.g. "United States") from before
  // the country field became a select — fall back to US rather than show a
  // blank/invalid <select>.
  const [countryDraft, setCountryDraft] = useState(() =>
    restoredDrafts.country && COUNTRY_OPTIONS.some((c) => c.value === restoredDrafts.country)
      ? restoredDrafts.country
      : 'US',
  );
  const [businessNameDraft, setBusinessNameDraft] = useState(restoredDrafts.businessName || '');
  const [websiteDraft, setWebsiteDraft] = useState(restoredDrafts.website || '');
  const [websiteReviewed, setWebsiteReviewed] = useState(restoredDrafts.websiteReviewed ?? '');
  const [websiteFacts, setWebsiteFacts] = useState({ services: restoredDrafts.services ?? [], faqs: restoredDrafts.faqs ?? [] });
  const [acceptTermsDraft, setAcceptTermsDraft] = useState(restoredDrafts.termsAccepted ?? false);
  const [voiceDraft, setVoiceDraft] = useState<(typeof VOICE_OPTIONS)[number]['id']>(
    restoredDrafts.voice ?? VOICE_OPTIONS[0].id,
  );
  const [agentStyleDraft, setAgentStyleDraft] =
    useState<(typeof AGENT_STYLE_OPTIONS)[number]['id']>(restoredDrafts.style ?? 'friendly_concise');
  // F10: no silent default — '' means "not chosen yet" and blocks Finish
  // until the owner explicitly picks one (see canContinueOpening).
  const [industryDraft, setIndustryDraft] = useState<PendingAgentSetup['industry'] | ''>(
    (restoredDrafts.industry as PendingAgentSetup['industry']) || '',
  );
  const industryPrefilled = useRef(false);
  const [transferNumberDraft, setTransferNumberDraft] = useState<string>(restoredDrafts.transferNumber || '');
  // Law-firm-only, optional — no draft persistence needed (matches voiceDraft/agentStyleDraft).
  const [practiceAreasDraft, setPracticeAreasDraft] = useState<string[]>(restoredDrafts.practiceAreas ?? []);
  const [practiceAreaOtherDraft, setPracticeAreaOtherDraft] = useState(restoredDrafts.practiceAreaOther ?? '');
  const [playingVoiceId, setPlayingVoiceId] = useState<(typeof VOICE_OPTIONS)[number]['id'] | null>(
    null,
  );
  const [voicePreviewError, setVoicePreviewError] = useState<string | null>(null);
  const [answerDraft, setAnswerDraft] = useState('');
  const [extracted, setExtracted] = useState<ExtractedDraft>({});
  const [stateVersion, setStateVersion] = useState<number>(0);
  const [readyToDeploy, setReadyToDeploy] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [isFinalizing, setIsFinalizing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasHydrated, setHasHydrated] = useState(false);

  const openingTransitionTimer = useRef<number | null>(null);
  const finishTimer = useRef<number | null>(null);
  const speakingTimer = useRef<number | null>(null);
  const voiceAudioRef = useRef<HTMLAudioElement | null>(null);

  // Persist opening drafts every keystroke so a refresh doesn't wipe them.
  useEffect(() => {
    writeOpeningDrafts(draftsKey, {
      step: openingStep,
      termsAccepted: acceptTermsDraft,
      websiteReviewed,
      services: websiteFacts.services,
      faqs: websiteFacts.faqs,
      voice: voiceDraft,
      style: agentStyleDraft,
      practiceAreas: practiceAreasDraft,
      practiceAreaOther: practiceAreaOtherDraft,
      ownerName: ownerNameDraft || undefined,
      country: countryDraft || undefined,
      businessName: businessNameDraft || undefined,
      website: websiteDraft || undefined,
      industry: industryDraft || undefined,
      transferNumber: transferNumberDraft || undefined,
    });
  }, [draftsKey, openingStep, acceptTermsDraft, voiceDraft, agentStyleDraft, practiceAreasDraft, practiceAreaOtherDraft,
    ownerNameDraft, countryDraft, businessNameDraft, websiteDraft, websiteReviewed, websiteFacts,
    industryDraft, transferNumberDraft]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const url = conversationId
          ? `${FUNCTIONS_BASE}/saas-v2-setup-state?conversation_id=${encodeURIComponent(conversationId)}`
          : `${FUNCTIONS_BASE}/saas-v2-setup-state`;
        const res = await authedFetch(url, { method: 'GET', signal: AbortSignal.timeout(10_000) });
        if (cancelled) return;

        if (res.ok) {
          const data = await res.json();
          if (data.conversation && data.conversation.length > 0) {
            setMessages(
              data.conversation.map(
                (t: {
                  role: 'user' | 'assistant';
                  content: string;
                  ts: string;
                  tool?: { name: string; result_summary?: string };
                }) => ({
                  id: genId(),
                  role: t.role,
                  content: t.content,
                  ts: t.ts,
                  toolNote: t.tool ? `Ran ${t.tool.name}` : undefined,
                }),
              ),
            );
            setExtracted(data.extracted || {});
            if (typeof data.state_version === 'number') {
              setStateVersion(data.state_version);
            }
            if (data.conversation_id) {
              setConversationId(data.conversation_id);
              sessionStorage.setItem(storageKey, data.conversation_id);
            }
          } else {
            seedOpening();
          }
        } else if (res.status === 401) {
          // Session expired during hydration — don't silently seed a fresh
          // wizard the user can't submit. Bounce to /login with a note.
          setError('Your session expired. Please sign in again and continue.');
          navigate('/login');
          return;
        } else {
          reportHandledError(
            'V2SetupChat: hydrate non-ok',
            new Error(`saas-v2-setup-state ${res.status}`),
            { status: res.status },
          );
          seedOpening();
        }
      } catch (err) {
        reportHandledError('V2SetupChat: hydrate threw', err);
        seedOpening();
      } finally {
        if (!cancelled) setHasHydrated(true);
      }
    })();

    return () => {
      cancelled = true;
      if (openingTransitionTimer.current) window.clearTimeout(openingTransitionTimer.current);
      if (finishTimer.current) window.clearTimeout(finishTimer.current);
      if (speakingTimer.current) window.clearTimeout(speakingTimer.current);
      if (voiceAudioRef.current) {
        voiceAudioRef.current.pause();
        voiceAudioRef.current.src = '';
      }
      onSpeakingChange?.(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (typeof extracted.businessName === 'string' && extracted.businessName.trim()) {
      setBusinessNameDraft((prev) => prev || extracted.businessName || '');
    }
    if (typeof extracted.websiteUrl === 'string' && extracted.websiteUrl.trim()) {
      setWebsiteDraft((prev) => prev || extracted.websiteUrl || '');
    }
  }, [extracted.businessName, extracted.websiteUrl]);

  useEffect(() => {
    if (!onSpeakingChange) return;

    if (isStreaming || isFinalizing) {
      if (speakingTimer.current) window.clearTimeout(speakingTimer.current);
      onSpeakingChange(true);
      return;
    }

    const latestAssistantId = [...messages].reverse().find((m) => m.role === 'assistant')?.id;
    if (!latestAssistantId || !hasHydrated) {
      onSpeakingChange(false);
      return;
    }

    onSpeakingChange(true);
    if (speakingTimer.current) window.clearTimeout(speakingTimer.current);
    speakingTimer.current = window.setTimeout(() => {
      onSpeakingChange(false);
      speakingTimer.current = null;
    }, ASSISTANT_SPEAKING_MS);

    return () => {
      if (speakingTimer.current) {
        window.clearTimeout(speakingTimer.current);
        speakingTimer.current = null;
      }
    };
  }, [hasHydrated, isFinalizing, isStreaming, messages, onSpeakingChange]);

  function seedOpening() {
    const id = genId();
    setMessages([
      { id, role: 'assistant', content: SEED_GREETING, ts: new Date().toISOString() },
    ]);
  }

  async function sendMessage(rawText: string) {
    const text = rawText.trim();
    if (!text || isStreaming || isFinalizing) return;

    setError(null);
    setAnswerDraft('');

    const userMsg: ChatMessage = {
      id: genId(),
      role: 'user',
      content: text,
      ts: new Date().toISOString(),
    };
    setMessages((m) => [...m, userMsg]);
    setIsStreaming(true);

    try {
      const res = await authedFetch(`${FUNCTIONS_BASE}/saas-v2-setup-conversation`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          conversation_id: conversationId,
          user_message: text,
        }),
      });

      const data = await readResponseJson<TurnResponse>(res);
      if (!res.ok || data.error) {
        // 401 in the middle of the wizard = session expired. Show a
        // friendly re-auth prompt instead of the raw "Missing bearer
        // token" string that the API returns.
        if (res.status === 401) {
          setError('Your session expired. Please sign in again and continue.');
        } else {
          setError(data.error || `Setup error (${res.status}). Try again.`);
        }
        setIsStreaming(false);
        return;
      }

      if (data.conversation_id) {
        setConversationId(data.conversation_id);
        sessionStorage.setItem(storageKey, data.conversation_id);
      }
      setExtracted(data.extracted || {});
      if (typeof data.state_version === 'number') {
        setStateVersion(data.state_version);
      }
      setReadyToDeploy(!!data.ready_to_deploy);

      const aid = genId();
      const toolNote = data.tool ? `Ran ${data.tool.name}` : undefined;
      const assistantMessage = data.assistant_message || 'Got it.';
      setMessages((m) => [
        ...m,
        {
          id: aid,
          role: 'assistant',
          content: assistantMessage,
          ts: new Date().toISOString(),
          toolNote,
        },
      ]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Network error. Try again.');
    } finally {
      setIsStreaming(false);
    }
  }

  async function deployAgent() {
    if (!conversationId) return;
    setIsFinalizing(true);
    setError(null);
    try {
      const res = await authedFetch(`${FUNCTIONS_BASE}/saas-v2-setup-finalize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          conversation_id: conversationId,
          expected_state_version: stateVersion,
          confirm: true,
        }),
      });
      const data = await readResponseJson<{ code?: string; error?: string; redirect_to?: string }>(res);
      if (res.status === 409 || data.code === 'state_drift') {
        setError(
          data.error ||
            'Setup state changed since you reviewed it. Refresh to see the latest draft, then re-confirm deploy.',
        );
        setIsFinalizing(false);
        return;
      }
      if (!res.ok || data.error) {
        setError(data.error || 'Deploy failed. Try again.');
        setIsFinalizing(false);
        return;
      }
      sessionStorage.removeItem(storageKey);
      const redirect = data.redirect_to || '/v2';
      navigate(redirect);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Deploy failed. Try again.');
      setIsFinalizing(false);
    }
  }

  function advanceOpeningStep(nextStep: OpeningStep) {
    setIsOpeningTransitioning(true);
    if (openingTransitionTimer.current) window.clearTimeout(openingTransitionTimer.current);
    openingTransitionTimer.current = window.setTimeout(() => {
      setOpeningStep(nextStep);
      setIsOpeningTransitioning(false);
    }, 360);
  }

  function previousOpeningStep() {
    if (isOpeningTransitioning) return;
    if (openingStep === 'business') {
      advanceOpeningStep('owner');
      return;
    }
    if (openingStep === 'agent') {
      advanceOpeningStep('business');
      return;
    }
    if (openingStep === 'practiceAreas') {
      advanceOpeningStep('agent');
    }
  }

  function togglePracticeArea(label: string) {
    setPracticeAreasDraft((prev) =>
      prev.includes(label) ? prev.filter((l) => l !== label) : [...prev, label],
    );
  }

  function stopVoicePreview() {
    const audio = voiceAudioRef.current;
    if (!audio) return;

    audio.pause();
    audio.currentTime = 0;
    setPlayingVoiceId(null);
  }

  async function selectAndPreviewVoice(voice: (typeof VOICE_OPTIONS)[number]) {
    setVoiceDraft(voice.id);
    setVoicePreviewError(null);

    if (playingVoiceId === voice.id) {
      stopVoicePreview();
      return;
    }

    const audio = voiceAudioRef.current ?? new Audio();
    voiceAudioRef.current = audio;
    audio.pause();
    audio.currentTime = 0;
    audio.src = voice.previewUrl;
    audio.onended = () => setPlayingVoiceId(null);
    audio.onerror = () => {
      setPlayingVoiceId(null);
      setVoicePreviewError('Voice preview could not play. You can still choose this voice.');
    };

    try {
      setPlayingVoiceId(voice.id);
      await audio.play();
    } catch {
      setPlayingVoiceId(null);
      setVoicePreviewError('Voice preview could not play. You can still choose this voice.');
    }
  }

  async function submitOpeningStep() {
    if (openingStep === 'owner') {
      if (!ownerNameDraft.trim() || !countryDraft.trim()) return;
      advanceOpeningStep('business');
      return;
    }

    if (openingStep === 'business') {
      if (!businessNameDraft.trim() || !acceptTermsDraft) return;
      const normalizedWebsite = normalizeOptionalWebsite(websiteDraft);
      if (normalizedWebsite.error) {
        setError(normalizedWebsite.error);
        return;
      }
      setWebsiteDraft(normalizedWebsite.value);
      setError(null);
      if (normalizedWebsite.value && websiteReviewed !== normalizedWebsite.value) {
        if (websiteIntel.status === 'scanning') return;
        if (websiteIntel.intel?.websiteUrl !== normalizedWebsite.value) {
          const preview = await websiteIntel.run(normalizedWebsite.value, userId);
          if (!preview) {
            setWebsiteReviewed(normalizedWebsite.value);
            setError('We could not read that website. You can continue with your business details.');
          }
          return;
        }
        setWebsiteFacts({ services: websiteIntel.intel.services, faqs: websiteIntel.intel.faqs });
        setWebsiteReviewed(normalizedWebsite.value);
      }
      // F10: pre-fill (not silently default) Law firm when the name/website
      // reads as a law firm, so the legal-guardrail prompt applies without
      // making the owner hunt for it — still editable, still explicit.
      if (
        !industryDraft &&
        !industryPrefilled.current &&
        LAW_FIRM_NAME_PATTERN.test(`${businessNameDraft} ${normalizedWebsite.value}`)
      ) {
        industryPrefilled.current = true;
        setIndustryDraft('law_firm');
      }
      advanceOpeningStep('agent');
      return;
    }

    if (openingStep === 'agent') {
      if (!ownerNameDraft.trim() || !countryDraft.trim() || !businessNameDraft.trim() || !industryDraft) return;
      if (normalizeSetupTransferNumber(transferNumberDraft, countryDraft) === null) {
        setError('Enter a transfer number with its country code, like +1 202 555 0123.');
        return;
      }
      const normalizedWebsite = normalizeOptionalWebsite(websiteDraft);
      if (normalizedWebsite.error) {
        setError(normalizedWebsite.error);
        return;
      }
      setError(null);
      // Law firms get one more optional step (practice areas) before deploy;
      // every other industry finalizes here same as before.
      if (industryDraft === 'law_firm') {
        advanceOpeningStep('practiceAreas');
        return;
      }
      finalizeAndDeploy();
      return;
    }

    // openingStep === 'practiceAreas'
    finalizeAndDeploy();
  }

  function finalizeAndDeploy() {
    const ownerName = ownerNameDraft.trim();
    const country = countryDraft.trim();
    const companyName = businessNameDraft.trim();
    const normalizedWebsite = normalizeOptionalWebsite(websiteDraft);
    if (normalizedWebsite.error) {
      setError(normalizedWebsite.error);
      advanceOpeningStep('business');
      return;
    }
    const transferNumber = normalizeSetupTransferNumber(transferNumberDraft, country);
    if (transferNumber === null) {
      setError('Enter a transfer number with its country code, like +1 202 555 0123.');
      advanceOpeningStep('agent');
      return;
    }
    const website = normalizedWebsite.value;
    if (!ownerName || !country || !companyName || !industryDraft || !acceptTermsDraft) return;
    const voice = VOICE_OPTIONS.find((option) => option.id === voiceDraft) ?? VOICE_OPTIONS[0];
    setError(null);
    // Practice-area chips become named services (no price/duration — just
    // tells the agent prompt/KB what the firm handles). NaN keeps
    // provisionAgentSetup's Number.isFinite checks writing null instead of a
    // fake $0 price.
    const practiceAreaServices = [
      ...websiteFacts.services,
      ...practiceAreasDraft.filter((label) => label !== 'Other'),
      ...(practiceAreasDraft.includes('Other') && practiceAreaOtherDraft.trim()
        ? [practiceAreaOtherDraft.trim()]
        : []),
    ].map((service) => typeof service === 'string' ? { name: service, duration: Number.NaN, price: Number.NaN } : service);
    savePendingAgentSetup(userId, {
      ownerName,
      businessName: companyName,
      websiteUrl: website,
      skipWebsiteScrape: true,
      faqs: websiteFacts.faqs,
      country,
      industry: industryDraft,
      voiceId: voice.id,
      goal: 'book-appointments',
      tone: agentStyleDraft,
      transferNumber,
      createdAt: new Date().toISOString(),
      ...(practiceAreaServices.length ? { services: practiceAreaServices } : {}),
    });
    sessionStorage.removeItem(storageKey);
    setIsOpeningTransitioning(true);
    if (finishTimer.current) window.clearTimeout(finishTimer.current);
    finishTimer.current = window.setTimeout(() => {
      navigate('/setup/loading', { replace: true });
    }, 420);
  }

  function onAnswerKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendMessage(answerDraft);
    }
  }

  const hasUserMessages = messages.some((m) => m.role === 'user');
  const latestAssistantMessage = [...messages].reverse().find((m) => m.role === 'assistant') || null;
  const latestAssistantFinished = !!latestAssistantMessage;
  const showResponseFields =
    hasHydrated && !isStreaming && !isFinalizing && !readyToDeploy && latestAssistantFinished;
  const showOpeningFields = showResponseFields && !hasUserMessages;
  const openingAssistantMessage = latestAssistantMessage;
  const openingPromptText =
    openingStep === 'owner' && openingAssistantMessage
      ? openingAssistantMessage.content
      : OPENING_STEP_PROMPTS[openingStep];
  const canContinueOpening =
    openingStep === 'owner'
      ? !!ownerNameDraft.trim() && !!countryDraft.trim()
      : openingStep === 'business'
        ? !!businessNameDraft.trim() && acceptTermsDraft
        : !!voiceDraft && !!industryDraft;

  return (
    <div className="v2-setup-chat flex w-full max-w-3xl flex-col bg-transparent">
      <style>
        {`
          .v2-setup-chat input:-webkit-autofill,
          .v2-setup-chat input:-webkit-autofill:hover,
          .v2-setup-chat input:-webkit-autofill:focus,
          .v2-setup-chat input:-webkit-autofill:active {
            -webkit-text-fill-color: #ffffff !important;
            caret-color: #ffffff;
            -webkit-box-shadow: 0 0 0 1000px rgba(5, 5, 7, 0.96) inset !important;
            box-shadow: 0 0 0 1000px rgba(5, 5, 7, 0.96) inset !important;
            border-bottom-color: rgba(255, 255, 255, 0.92) !important;
            transition: background-color 9999s ease-in-out 0s;
          }

          @keyframes v2SetupFieldFadeIn {
            0% {
              opacity: 0;
              transform: translateY(16px);
              filter: blur(10px);
            }
            100% {
              opacity: 1;
              transform: translateY(0);
              filter: blur(0);
            }
          }

          @keyframes v2SetupPromptFadeIn {
            0% {
              opacity: 0;
              transform: translateX(18px);
              filter: blur(10px);
            }
            100% {
              opacity: 1;
              transform: translateX(0);
              filter: blur(0);
            }
          }
        `}
      </style>
      <div className="mx-auto w-full max-w-xl px-1 pt-3">
        {readyToDeploy && <div className="text-center text-xs font-medium text-emerald-300">Ready to deploy</div>}
      </div>

      {error && (
        <div className="mx-1 mt-3 rounded-lg border border-rose-400/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          {error}
        </div>
      )}

      <div className="mx-auto flex w-full max-w-2xl flex-col items-start space-y-7 overflow-visible px-1 py-4" aria-live="polite">
        {!hasHydrated && <p role="status">Loading your setup&hellip;</p>}
        {!showOpeningFields && messages.map((m) => <MessageText key={m.id} message={m} />)}

        {showOpeningFields && (
          <div
            className={cn(
              'w-full max-w-2xl space-y-8 transition-all duration-300 ease-out',
              isOpeningTransitioning ? 'translate-y-2 opacity-0 blur-sm' : 'translate-y-0 opacity-100 blur-0',
            )}
          >
            <div
              className="flex w-full justify-start"
              style={{ animation: 'v2SetupPromptFadeIn 700ms cubic-bezier(0.22, 1, 0.36, 1) both' }}
            >
              <p className="max-w-2xl whitespace-pre-wrap text-left text-2xl font-semibold leading-tight tracking-[-0.03em] text-white sm:text-3xl">
                {openingPromptText}
              </p>
            </div>

            {openingStep === 'owner' && (
              <div className="grid gap-8 sm:grid-cols-2">
                <div
                  className="opacity-0"
                  style={{ animation: 'v2SetupFieldFadeIn 700ms cubic-bezier(0.22, 1, 0.36, 1) 80ms both' }}
                >
                  <Input
                    id="v2-owner-name"
                    aria-label="Owner name"
                    label="Owner name"
                    value={ownerNameDraft}
                    onChange={(e) => setOwnerNameDraft(e.target.value)}
                    className="w-full"
                    autoComplete="name"
                  />
                </div>
                <div
                  className="opacity-0"
                  style={{ animation: 'v2SetupFieldFadeIn 700ms cubic-bezier(0.22, 1, 0.36, 1) 220ms both' }}
                >
                  <label className="block">
                    <span className="mb-2 block text-xs font-semibold uppercase tracking-wide text-white/70">
                      Country
                    </span>
                    <select
                      id="v2-country"
                      aria-label="Country"
                      value={countryDraft}
                      onChange={(e) => setCountryDraft(e.target.value)}
                      autoComplete="country"
                      className="w-full rounded-2xl border border-white/25 bg-white/10 px-4 py-3 text-sm text-white focus:border-white focus:outline-none"
                    >
                      {COUNTRY_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value} className="bg-slate-900 text-white">
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>
            )}

            {openingStep === 'business' && (
              <div className="grid gap-8 sm:grid-cols-2">
                <div
                  className="opacity-0"
                  style={{ animation: 'v2SetupFieldFadeIn 700ms cubic-bezier(0.22, 1, 0.36, 1) 80ms both' }}
                >
                  <Input
                    id="v2-company-name"
                    aria-label="Business Name"
                    label="Business Name"
                    value={businessNameDraft}
                    onChange={(e) => setBusinessNameDraft(e.target.value)}
                    className="w-full"
                    autoComplete="organization"
                  />
                </div>
                <div
                  className="opacity-0"
                  style={{ animation: 'v2SetupFieldFadeIn 700ms cubic-bezier(0.22, 1, 0.36, 1) 220ms both' }}
                >
                  <Input
                    id="v2-website-url"
                    aria-label="Business website - optional"
                    label="Website - optional"
                    type="url"
                    value={websiteDraft}
                    onChange={(e) => {
                      setWebsiteDraft(e.target.value);
                      setWebsiteReviewed('');
                      setWebsiteFacts({ services: [], faqs: [] });
                      if (error) setError(null);
                    }}
                    className="w-full"
                    autoComplete="url"
                    aria-invalid={error ? true : undefined}
                  />
                </div>
                {websiteIntel.status === 'scanning' && <p role="status" className="col-span-full">Reading your website&hellip;</p>}
                {websiteIntel.intel?.websiteUrl === websiteDraft && websiteReviewed !== websiteDraft && (
                  <div className="col-span-full space-y-2 rounded-xl border border-white/20 p-4 text-sm" role="region" aria-label="Imported website information">
                    <p className="font-semibold">Review the details your agent would use</p>
                    {websiteIntel.degraded && <p>Some website information was unavailable. You can continue with the details you entered.</p>}
                    {websiteIntel.intel.services.map((service, index) => <p key={index}>{service.name}</p>)}
                    {websiteIntel.intel.faqs.map((faq, index) => <p key={index}><strong>{faq.question}</strong><br />{faq.answer}</p>)}
                    {(websiteIntel.intel.services.length > 0 || websiteIntel.intel.faqs.length > 0) && (
                      <button type="button" className="underline" onClick={() => setWebsiteReviewed(websiteDraft)}>Continue without importing</button>
                    )}
                  </div>
                )}
                <label
                  htmlFor="v2-accept-terms"
                  className="col-span-full flex items-start gap-2.5 pt-1 text-sm text-white/60 opacity-0"
                  style={{ animation: 'v2SetupFieldFadeIn 700ms cubic-bezier(0.22, 1, 0.36, 1) 340ms both' }}
                >
                  <input
                    id="v2-accept-terms"
                    type="checkbox"
                    checked={acceptTermsDraft}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setAcceptTermsDraft(checked);
                      if (checked) void recordTosAcceptance('signup_wizard');
                    }}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-white"
                  />
                  <span>
                    I agree to the{' '}
                    <a href="/terms-of-service" target="_blank" rel="noreferrer" className="underline hover:text-white/80">
                      Terms of Service
                    </a>{' '}
                    and{' '}
                    <a href="/privacy-policy" target="_blank" rel="noreferrer" className="underline hover:text-white/80">
                      Privacy Policy
                    </a>
                  </span>
                </label>
              </div>
            )}

            {openingStep === 'agent' && (
              <div className="space-y-7">
                {/* F10: Industry sits above Voice/Call style, and is required
                    (no silent "Other" default) — see canContinueOpening. */}
                <div
                  className="grid gap-4 opacity-0 sm:grid-cols-2"
                  style={{ animation: 'v2SetupFieldFadeIn 700ms cubic-bezier(0.22, 1, 0.36, 1) 40ms both' }}
                >
                  <label className="block">
                    <span className="mb-2 block text-xs font-semibold uppercase tracking-wide text-white/70">Industry</span>
                    <select
                      value={industryDraft}
                      onChange={(e) => setIndustryDraft(e.target.value as PendingAgentSetup['industry'])}
                      required
                      className="w-full rounded-2xl border border-white/25 bg-white/10 px-4 py-3 text-sm text-white focus:border-white focus:outline-none"
                    >
                      <option value="" disabled hidden className="bg-slate-900 text-white">
                        Select an industry
                      </option>
                      {INDUSTRY_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value} className="bg-slate-900 text-white">
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block">
                    <span className="mb-2 block text-xs font-semibold uppercase tracking-wide text-white/70">
                      Transfer number <span className="font-normal normal-case text-white/50">(optional)</span>
                    </span>
                    <input
                      type="tel"
                      value={transferNumberDraft}
                      onChange={(e) => setTransferNumberDraft(e.target.value)}
                      placeholder="+1 555 123 4567"
                      inputMode="tel"
                      autoComplete="tel"
                      className="w-full rounded-2xl border border-white/25 bg-white/10 px-4 py-3 text-sm text-white placeholder-white/40 focus:border-white focus:outline-none"
                    />
                    <span className="mt-1 block text-xs text-white/50">Calls the agent can't handle are forwarded here.</span>
                  </label>
                </div>

                <details className="space-y-4">
                  <summary className="cursor-pointer text-sm text-white/80">Customize voice and call style</summary>
                  <fieldset
                    aria-label="Choose voice"
                    className="grid gap-3 opacity-0 sm:grid-cols-3"
                    style={{ animation: 'v2SetupFieldFadeIn 700ms cubic-bezier(0.22, 1, 0.36, 1) 80ms both' }}
                  >
                    <legend className="col-span-full text-sm font-semibold text-white/80">
                      Voice
                    </legend>
                    {VOICE_OPTIONS.map((voice) => (
                      <button
                        key={voice.id}
                        type="button"
                        role="radio"
                        aria-checked={voiceDraft === voice.id}
                        aria-label={`${voice.name} voice`}
                        onClick={() => void selectAndPreviewVoice(voice)}
                        className={cn(
                          'rounded-2xl border px-4 py-4 text-left transition',
                          voiceDraft === voice.id
                            ? 'border-white bg-white/20 shadow-[0_16px_50px_rgba(255,255,255,0.10)]'
                            : 'border-white/25 bg-white/10 hover:bg-white/15',
                        )}
                      >
                        <span className="flex items-center justify-between gap-3 text-sm font-semibold text-white">
                          {voice.name}
                          <span className="rounded-full border border-white/15 bg-black/20 px-2 py-0.5 text-[10px] font-medium uppercase tracking-[0.16em] text-white/65">
                            {playingVoiceId === voice.id ? 'Playing' : 'Play'}
                          </span>
                        </span>
                        <span className="mt-1 block text-xs text-white/65">{voice.description}</span>
                      </button>
                    ))}
                  </fieldset>
                  {voicePreviewError && (
                    <p className="text-left text-xs text-amber-200/85">{voicePreviewError}</p>
                  )}
                  <div
                    className="opacity-0"
                    style={{ animation: 'v2SetupFieldFadeIn 700ms cubic-bezier(0.22, 1, 0.36, 1) 220ms both' }}
                  >
                    <fieldset
                      aria-label="Agent call style"
                      className="grid gap-3 sm:grid-cols-3"
                    >
                      <legend className="col-span-full text-sm font-semibold text-white/80">
                        Call style
                      </legend>
                      {AGENT_STYLE_OPTIONS.map((style) => (
                        <button
                          key={style.id}
                          type="button"
                          role="radio"
                          aria-checked={agentStyleDraft === style.id}
                          aria-label={style.title}
                          onClick={() => setAgentStyleDraft(style.id)}
                          className={cn(
                            'rounded-2xl border px-4 py-4 text-left transition',
                            agentStyleDraft === style.id
                              ? 'border-white bg-white/20 shadow-[0_16px_50px_rgba(255,255,255,0.10)]'
                              : 'border-white/25 bg-white/10 hover:bg-white/15',
                          )}
                        >
                          <span className="block text-sm font-semibold text-white">{style.title}</span>
                          <span className="mt-1 block text-xs text-white/65">{style.description}</span>
                        </button>
                      ))}
                    </fieldset>
                  </div>
                </details>
              </div>
            )}

            {openingStep === 'practiceAreas' && (
              <div
                className="space-y-4 opacity-0"
                style={{ animation: 'v2SetupFieldFadeIn 700ms cubic-bezier(0.22, 1, 0.36, 1) 40ms both' }}
              >
                <fieldset aria-label="Practice areas" className="grid gap-3 sm:grid-cols-3">
                  <legend className="col-span-full text-sm font-semibold text-white/80">
                    Practice areas <span className="font-normal text-white/50">(skip if you'd rather set this up later)</span>
                  </legend>
                  {PRACTICE_AREA_OPTIONS.map((label) => (
                    <button
                      key={label}
                      type="button"
                      role="checkbox"
                      aria-checked={practiceAreasDraft.includes(label)}
                      onClick={() => togglePracticeArea(label)}
                      className={cn(
                        'flex items-center gap-2 rounded-2xl border px-4 py-3 text-left text-sm font-medium transition',
                        practiceAreasDraft.includes(label)
                          ? 'border-white bg-white text-slate-900 shadow-[0_16px_50px_rgba(255,255,255,0.18)]'
                          : 'border-white/25 bg-white/10 text-white/85 hover:bg-white/15',
                      )}
                    >
                      {practiceAreasDraft.includes(label) && (
                        <Check className="h-4 w-4 flex-shrink-0" strokeWidth={2.5} />
                      )}
                      {label}
                    </button>
                  ))}
                </fieldset>
                {practiceAreasDraft.includes('Other') && (
                  <Input
                    id="v2-practice-area-other"
                    aria-label="Other practice area"
                    label="Other practice area"
                    value={practiceAreaOtherDraft}
                    onChange={(e) => setPracticeAreaOtherDraft(e.target.value)}
                    className="w-full max-w-sm"
                  />
                )}
              </div>
            )}

            <div
              className="flex items-center gap-3 opacity-0"
              style={{ animation: 'v2SetupFieldFadeIn 700ms cubic-bezier(0.22, 1, 0.36, 1) 360ms both' }}
            >
              {openingStep !== 'owner' && (
                <button
                  type="button"
                  onClick={previousOpeningStep}
                  disabled={isOpeningTransitioning || isStreaming || isFinalizing}
                  className={SETUP_BUTTON_SECONDARY}
                >
                  Previous
                </button>
              )}
              <button
                type="button"
                onClick={submitOpeningStep}
                disabled={!canContinueOpening || isOpeningTransitioning || isStreaming || isFinalizing || websiteIntel.status === 'scanning'}
                className={SETUP_BUTTON_PRIMARY}
              >
                {openingStep === 'practiceAreas' || (openingStep === 'agent' && industryDraft !== 'law_firm')
                  ? 'Finish'
                  : openingStep === 'business' && websiteIntel.intel?.websiteUrl === websiteDraft && websiteReviewed !== websiteDraft
                    ? 'Use these details and continue'
                    : 'Continue'}
              </button>
            </div>
          </div>
        )}

        {showResponseFields && hasUserMessages && (
          <div className="flex w-full max-w-xl items-end gap-3">
            <div className="flex-1">
              <Input
                id="v2-setup-answer"
                aria-label="Your answer"
                label="Your answer"
                value={answerDraft}
                onChange={(e) => setAnswerDraft(e.target.value)}
                onKeyDown={onAnswerKeyDown}
                className="w-full"
              />
            </div>
            <button
              type="button"
              onClick={() => void sendMessage(answerDraft)}
              disabled={!answerDraft.trim() || isStreaming || isFinalizing}
              className={SETUP_BUTTON_PRIMARY}
            >
              Continue
            </button>
          </div>
        )}
      </div>

      {readyToDeploy && (
        <div className="mx-1 mb-3 flex items-center justify-between gap-3 rounded-xl border border-emerald-400/40 bg-emerald-500/10 px-4 py-3">
          <div className="text-sm">
            <div className="font-semibold text-emerald-200">Everything is set</div>
            <div className="text-xs text-emerald-300/80">
              Deploys two agents: inbound receptionist and speed-to-lead follow-up.
            </div>
          </div>
          <button
            onClick={deployAgent}
            disabled={isFinalizing}
            className="inline-flex h-11 items-center justify-center rounded-xl bg-emerald-600 px-5 text-sm font-medium text-white transition-colors hover:bg-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-200 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {isFinalizing ? 'Deploying...' : 'Deploy agent'}
          </button>
        </div>
      )}
    </div>
  );
};

const MessageText: React.FC<{ message: ChatMessage }> = ({ message }) => {
  const isUser = message.role === 'user';

  return (
    <div className="flex w-full justify-start">
      <div
        className={cn(
          'max-w-2xl whitespace-pre-wrap text-left leading-tight',
          isUser
            ? 'text-base font-medium text-white/60'
            : 'text-2xl font-semibold tracking-[-0.03em] text-white sm:text-3xl',
        )}
        style={{ animation: 'v2SetupPromptFadeIn 600ms cubic-bezier(0.22, 1, 0.36, 1) both' }}
      >
        {message.toolNote && !isUser && (
          <div className="mb-1 text-[10px] font-medium uppercase tracking-[0.14em] text-amber-300">
            {message.toolNote}
          </div>
        )}
        <div>{message.content}</div>
      </div>
    </div>
  );
};

async function readResponseJson<T>(
  res: Response,
): Promise<Partial<T> & { error?: string }> {
  const responseWithText = res as Response & { text?: () => Promise<string> };
  if (typeof responseWithText.text === 'function') {
    const raw = await responseWithText.text();
    if (!raw) return {};
    try {
      return JSON.parse(raw) as Partial<T> & { error?: string };
    } catch {
      return { error: raw } as Partial<T> & { error?: string };
    }
  }

  try {
    return (await res.json()) as Partial<T> & { error?: string };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : `Setup error (${res.status}). Try again.`,
    } as Partial<T> & { error?: string };
  }
}

export default V2SetupChat;
