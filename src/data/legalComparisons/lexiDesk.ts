import type { LegalComparisonData } from './types';
import { boltcallPlansTable } from './boltcall';

const c = (text: string, ...src: string[]) => ({ text, src });

const lexiDesk: LegalComparisonData = {
  competitor: 'Lexidesk',
  path: '/compare/boltcall-vs-lexidesk',
  slug: 'lexidesk',
  title: 'Boltcall vs Lexidesk for Law Firms: Pricing, Intake & Fit (2026)',
  description:
    'Boltcall vs Lexidesk for law firms. Published versus quote-based pricing, intake, retainer signing, CRM integrations, languages, and where each one fits. Sources linked.',
  h1: 'Boltcall vs Lexidesk for law firms: pricing, intake and fit',
  publishDate: '2026-12-22',
  modifiedDate: '2026-12-22',
  verifiedLabel: 'December 22, 2026',
  intro: [
    'Lexidesk is an AI client intake platform for law firms. It answers calls and chats, scores leads, books consultations, sends retainers for e-signature, and connects to legal CRMs including Clio. Boltcall is speed-to-lead software for law firms: it answers calls and texts and calls new web-form leads back right away, on published flat monthly plans.',
    'This page uses only what each company publishes. Lexidesk facts link to a numbered source at the bottom. Lexidesk does not publish prices, so we do not state one. Check their current pricing with them.',
  ],
  answer: {
    query: 'Boltcall vs Lexidesk for a law firm, which one fits',
    definition:
      'Lexidesk is a quote-based AI intake platform for law firms with deep CRM and retainer-signing features, and Boltcall is speed-to-lead software for law firms with published flat monthly plans.',
    stat: 'Lexidesk lists 60+ languages, e-signature retainers, and native Clio Manage, Clio Grow, MyCase, Filevine and Lawmatics integrations. It does not publish prices. Boltcall publishes $549, $897 and $4,997 per month with free setup.',
    outcome:
      'Choose Lexidesk if you want a custom-built intake agent wired into your CRM and you are fine getting a quote first. Look at Boltcall if you want a published flat price you can start today and your main leak is slow follow-up on web forms and missed calls. Lexidesk figures are footnoted below.',
  },
  glance: [
    {
      label: 'Who answers',
      boltcall: 'AI only. Can transfer to your own staff. No staffed human receptionists.',
      competitor: c('AI intake agent, 24/7, with warm transfers to your team.', 'home'),
    },
    {
      label: 'Entry price',
      boltcall: '$549 per month (Starter), free setup',
      competitor: c('Not published. Pricing is set after a fit assessment call.', 'pricing'),
    },
    {
      label: 'What you are billed for',
      boltcall: 'A flat monthly price with a shared credit pool for calls, texts and chat (1 AI voice minute = 10 credits)',
      competitor: c('One flat monthly fee that scales with call and chat volume, per its pricing page. Per-conversation and per-minute options are mentioned on the home page.', 'home', 'pricing'),
    },
    {
      label: 'New web-form lead',
      boltcall: 'Immediate AI callback, 8am to 9pm in the lead\'s local time, and only if the lead gave a phone number',
      competitor: c('Outbound calling with instant callbacks and lead revival is listed.', 'home'),
    },
    {
      label: 'Retainer signing',
      boltcall: 'No. Your team sends the engagement agreement.',
      competitor: c('E-signature retainers with an audit trail are listed.', 'home'),
    },
    {
      label: 'Native Clio / MyCase',
      boltcall: 'No. Connect through Zapier, Make or webhooks.',
      competitor: c('Yes. Clio Manage, Clio Grow, MyCase, Filevine, Lawmatics, HubSpot, HighLevel and Actionstep are listed.', 'home'),
    },
    {
      label: 'Languages',
      boltcall: 'Each agent runs in English or Spanish, not both on the same call.',
      competitor: c('60+ languages, including Spanish with mid-call switching.', 'home'),
    },
    {
      label: 'Setup',
      boltcall: 'About 5 minutes, self-serve. Free setup.',
      competitor: c('A dedicated AI engineer builds a custom agent in 2 to 3 days.', 'pricing'),
    },
    {
      label: 'Contract',
      boltcall: 'Cancel any time (auto-renews, cancellation at period end). See Terms for refund details.',
      competitor: c('Month to month. No long-term contract, no annual lock-in.', 'pricing'),
    },
  ],
  pricing: {
    intro:
      'Lexidesk does not publish dollar amounts, so there is no honest side-by-side price table. This section shows what each company publishes and leaves the number to a quote.',
    competitorTables: [
      {
        title: 'What Lexidesk publishes about price',
        note: c('All items are from the Lexidesk home and pricing pages.', 'home', 'pricing'),
        columns: ['Item', 'What Lexidesk says'],
        rows: [
          ['Dollar amounts', 'Not published'],
          ['How a price is set', 'After a fit assessment call. Depends on call and chat volume, channels and integrations.'],
          ['Contract', 'Month to month, no long-term contract'],
          ['Features by tier', 'Pricing page says all plans have the same package'],
        ],
      },
    ],
    boltcallTable: boltcallPlansTable,
  },
  competitorWins: [
    c('Retainer e-signature with an audit trail inside the intake flow.', 'home'),
    c('Wider CRM coverage: Clio Manage, Clio Grow, MyCase, Filevine, Lawmatics, HubSpot, HighLevel and Actionstep, plus Calendly, Acuity, CallRail and CallTrackingMetrics.', 'home'),
    c('60+ languages with mid-call switching.', 'home'),
    c('A custom agent built by a dedicated AI engineer, with white-glove onboarding.', 'pricing'),
    c('An intake auditor that analyses call performance, and marketing attribution by channel.', 'home'),
    c('A referral network for routing declined cases to partners.', 'home'),
  ],
  boltcallWins: [
    'Published prices. $549, $897 and $4,997 per month with free setup, so you know the cost before a sales call.',
    'Speed-to-lead is the product. A new web-form lead with a phone number gets an immediate AI callback from 8am to 9pm in their local time, and missed calls get a text-back. Both are in the Starter plan.',
    'Self-serve setup in about 5 minutes, without a build phase.',
    'Fixed intake guardrails on every call: AI and recording disclosure, no legal advice, no case assessment, urgent matters flagged to your team.',
  ],
  boltcallLimits: [
    'No staffed humans. Boltcall is AI only. It can transfer a call to your own number if you configure that.',
    'No native Clio, MyCase, Filevine or Lawmatics integration yet. You connect through Zapier, Make or webhooks, and it books into Google Calendar or Cal.com.',
    'No retainer e-signature, referral network or intake auditor.',
    'The credit pool caps usage: about 100 AI voice minutes per month on Starter if spent only on voice.',
    'Each agent runs in English or Spanish, not both on the same call.',
    'Boltcall is newer and has no public review profile on sites like G2 or Capterra to point to.',
  ],
  whoShouldChoose: {
    competitor: [
      'You want an intake agent built around your scripts and wired into Clio or another CRM.',
      'You need retainers signed inside the intake flow.',
      'You handle many languages beyond English and Spanish.',
      'You are fine booking a call to get a quote.',
    ],
    boltcall: [
      'You want a published flat price and a same-day start.',
      'Your biggest leak is how fast you reach new web-form leads and missed calls.',
      'AI-only intake with an always-on AI and recording disclosure fits your ethics review.',
      'Google Calendar or Cal.com, with Zapier or webhooks for the rest, is enough integration.',
    ],
  },
  legalSpecifics: [
    {
      topic: 'Intake',
      boltcall:
        'Intake scripts for personal injury, family, criminal defense, immigration and estate planning. Flags urgent matters and alerts your team by email. Does not give legal advice, assess a case, or quote fees unless your firm provides them.',
      competitor: c('Phone intake with lead scoring and returning-caller memory, for family, personal injury, medical malpractice, immigration, criminal defense, estate planning and employment law.', 'home'),
    },
    {
      topic: 'Conflict checks',
      boltcall: 'Asks for the names a conflict check needs, first. It does not check them against your client list.',
      competitor: c('Not mentioned on the pages we reviewed.', 'home', 'pricing'),
    },
    {
      topic: 'Practice management',
      boltcall: 'No native Clio, MyCase, Filevine or Lawmatics. Zapier, Make and webhooks. Books into Google Calendar or Cal.com.',
      competitor: c('Clio Manage, Clio Grow, MyCase, Filevine, HubSpot, HighLevel, Lawmatics and Actionstep.', 'home'),
    },
    {
      topic: 'AI and recording disclosure',
      boltcall: 'Every call opens with an AI disclosure and "this call may be recorded". The caller is told the call does not make them a client.',
      competitor: c('We did not find an AI disclosure statement on the pages we reviewed. Ask what callers hear and how recording notices are handled in your state.', 'home', 'pricing'),
    },
    {
      topic: 'Fee structure (Rule 5.4)',
      boltcall: 'Flat plan. No per-case fees and no share of fees.',
      competitor: c('Flat monthly fee set by volume. No per-case fee is listed. The referral network is a separate feature to review under your state rules.', 'home', 'pricing'),
    },
    {
      topic: 'Security statements',
      boltcall: 'Encrypted in transit (TLS 1.2+), sensitive data encrypted at rest (AES-256), role-based access with MFA, a DPA with sub-processor list, no training on calls without consent, data deleted 30 days after termination. Boltcall does not claim SOC 2 or health-information compliance. Details on the law firm security page.',
      competitor: c('We did not find security or compliance claims on the pages we reviewed. Ask for their documents.', 'home', 'pricing'),
    },
  ],
  faq: [
    {
      q: 'How much does Lexidesk cost?',
      a: c('Lexidesk does not publish a price. Its pricing page says the fee depends on call and chat volume, channels and integrations, and that you book a fit assessment call to get a number. Check their current pricing directly.', 'pricing'),
    },
    {
      q: 'How much does Boltcall cost?',
      a: 'Boltcall publishes three flat monthly plans: $549 Starter, $897 Pro and $4,997 Ultimate, with free setup. See the pricing page.',
    },
    {
      q: 'Does Boltcall integrate with Clio?',
      a: c('Not natively yet. Boltcall connects through Zapier, Make and webhooks and books into Google Calendar or Cal.com. Lexidesk lists Clio Manage and Clio Grow.', 'home'),
    },
    {
      q: 'Can either one sign retainers?',
      a: c('Lexidesk lists e-signature retainers with an audit trail. Boltcall does not sign retainers. Your team sends the engagement agreement after intake.', 'home'),
    },
    {
      q: 'Does Boltcall have live human receptionists?',
      a: 'No. Boltcall is AI only. It can transfer a call to your own staff if you set up a number.',
    },
    {
      q: 'Who makes this page?',
      a: 'Boltcall. We are one of the two products compared, so check every figure against the linked sources.',
    },
  ],
  methodology: [
    'Lexidesk facts come from its public website pages, read on December 22, 2026. Each one links to the page in Sources. We did not test either product\'s call quality and make no claims about it.',
    'Lexidesk does not publish prices, so this page states none for it. Third-party price figures exist online and we have not verified them.',
    'Boltcall facts come from our own product and plan configuration and Terms. We list our limits in the same detail as theirs.',
    'Features verified December 22, 2026. If a fact here is out of date, tell us and we will fix it.',
  ],
  related: [
    { label: 'Boltcall pricing', href: '/pricing' },
    { label: 'Law firm security', href: '/law-firm-security' },
    { label: 'Boltcall vs Smith.ai', href: '/compare/boltcall-vs-smith-ai' },
    { label: 'Smith.ai alternatives for law firms', href: '/compare/smith-ai-alternatives' },
    { label: 'All comparisons', href: '/comparisons' },
  ],
  sources: {
    home: { title: 'Lexidesk home page', url: 'https://lexidesk.ai/' },
    pricing: { title: 'Lexidesk pricing', url: 'https://lexidesk.ai/pricing' },
  },
};

export default lexiDesk;
