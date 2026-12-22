import type { LegalComparisonData } from './types';
import { boltcallPlansTable } from './boltcall';

const c = (text: string, ...src: string[]) => ({ text, src });

const legalClerk: LegalComparisonData = {
  competitor: 'LegalClerk.ai',
  path: '/compare/boltcall-vs-legalclerk',
  slug: 'legalclerk',
  title: 'Boltcall vs LegalClerk.ai for Law Firms: Pricing, Intake & Fit (2026)',
  description:
    'Boltcall vs LegalClerk.ai for law firms. Per-seat versus flat monthly pricing, intake, web-form callback, integrations, and where each one fits. Sources linked.',
  h1: 'Boltcall vs LegalClerk.ai for law firms: pricing, intake and fit',
  publishDate: '2026-12-22',
  modifiedDate: '2026-12-22',
  verifiedLabel: 'December 22, 2026',
  intro: [
    'LegalClerk.ai is an AI legal receptionist for law firms. It answers inbound calls, runs legal intake, and books appointments, and it prices per seat. Boltcall is speed-to-lead software for law firms: it answers calls and texts and calls new web-form leads back right away, on a flat monthly plan.',
    'This page uses only what each company publishes. LegalClerk.ai facts link to a numbered source at the bottom. If something is not stated on their pages, we say so instead of guessing.',
  ],
  answer: {
    query: 'Boltcall vs LegalClerk.ai for a law firm, which one fits',
    definition:
      'LegalClerk.ai is a law-firm AI receptionist priced per seat with unlimited calls, and Boltcall is speed-to-lead software for law firms priced as a flat monthly plan.',
    stat: 'LegalClerk.ai lists $400 per seat per month with unlimited calls and no setup fee, which is lower than Boltcall\'s $549 Starter plan for a one-seat firm. Boltcall adds an immediate AI callback to new web-form leads and missed-call text-back.',
    outcome:
      'Choose LegalClerk.ai if you want unlimited inbound call answering at a lower per-seat price. Look at Boltcall if the cases you lose are web-form leads and missed calls that nobody reached first. LegalClerk.ai figures are footnoted below.',
  },
  glance: [
    {
      label: 'Who answers',
      boltcall: 'AI only. Can transfer to your own staff. No staffed human receptionists.',
      competitor: c('AI legal receptionist. Optional live agent escalation is listed on the Enterprise plan only.', 'home', 'pricing'),
    },
    {
      label: 'Entry price',
      boltcall: '$549 per month (Starter), free setup',
      competitor: c('$400 per seat per month, $0 setup fee. A 7-day free trial is listed.', 'pricing'),
    },
    {
      label: 'What you are billed for',
      boltcall: 'A flat monthly price with a shared credit pool for calls, texts and chat (1 AI voice minute = 10 credits)',
      competitor: c('Per seat per month. All paid plans are listed as unlimited calls. The page does not define what counts as a seat.', 'pricing'),
    },
    {
      label: 'New web-form lead',
      boltcall: 'Immediate AI callback, 8am to 9pm in the lead\'s local time, and only if the lead gave a phone number',
      competitor: c('Not stated on the pages we reviewed. The pages describe inbound call answering.', 'home', 'pricing'),
    },
    {
      label: 'Missed calls and texting',
      boltcall: 'Missed-call text-back and SMS conversations',
      competitor: c('Text messaging is not mentioned on the pages we reviewed.', 'home', 'pricing'),
    },
    {
      label: 'Native Clio / MyCase',
      boltcall: 'No. Connect through Zapier, Make or webhooks.',
      competitor: c('Yes. Clio and MyCase are listed on the pricing page. The home page also lists Lawmatics, Google Calendar and Calendly.', 'home', 'pricing'),
    },
    {
      label: 'Conflict checks',
      boltcall: 'Collects the names a check needs. Does not run the check against your matters.',
      competitor: c('Not mentioned on the pages we reviewed.', 'home', 'pricing'),
    },
    {
      label: 'Languages',
      boltcall: 'Each agent runs in English or Spanish, not both on the same call.',
      competitor: c('Multilingual intake is listed on the Enterprise plan.', 'pricing'),
    },
    {
      label: 'Setup',
      boltcall: 'About 5 minutes, self-serve. Free setup.',
      competitor: c('$0 setup fee on the standard plan.', 'pricing'),
    },
    {
      label: 'Contract',
      boltcall: 'Cancel any time (auto-renews, cancellation at period end). See Terms for refund details.',
      competitor: c('Cancelable anytime on the Unlimited Calls plan. No long-term contract on standard plans.', 'pricing'),
    },
  ],
  pricing: {
    intro:
      'The two companies bill in different units. LegalClerk.ai bills per seat with unlimited calls. Boltcall bills a flat monthly price for a shared credit pool. LegalClerk.ai prices below are as published on the pricing page on the date in the Sources list.',
    competitorTables: [
      {
        title: 'LegalClerk.ai plans (billed per seat)',
        note: c(
          'All figures are from the LegalClerk.ai pricing page. The page does not define a seat. Ask them how seats map to your attorneys and staff before comparing totals.',
          'pricing',
        ),
        columns: ['Plan', 'Price', 'What is listed'],
        rows: [
          ['Free trial', '$0 per seat per month for 7 days', 'Note-taking, CPT code generation, call recording deletion'],
          ['Unlimited Calls', '$400 per seat per month, $0 setup fee', '24/7 AI legal receptionist, unlimited calls, call summaries, transcripts, appointment scheduling, CRM integrations, analytics'],
          ['Enterprise', 'Custom', 'Adds multi-location management, optional live agent escalation, multilingual intake, custom scripts and workflows, dedicated account manager, volume discounts'],
        ],
      },
    ],
    boltcallTable: boltcallPlansTable,
    illustration: {
      title: 'Illustration: a one-seat and a five-seat firm',
      assumptions: [
        'Illustration only, not a quote. Your numbers will differ.',
        'Assumes one seat means one attorney or staff member. LegalClerk.ai does not define a seat on its pricing page.',
        'Boltcall is priced per firm, not per seat. Plan limits are in the credit pool, not in seat count.',
      ],
      table: {
        title: 'Monthly price under that assumption',
        columns: ['Option', '1 seat', '5 seats'],
        rows: [
          [c('LegalClerk.ai Unlimited Calls', 'pricing'), '$400', '$2,000'],
          ['Boltcall Starter', '$549', '$549'],
          ['Boltcall Pro', '$897', '$897'],
        ],
      },
      takeaway:
        'A single-seat firm pays less with LegalClerk.ai. A larger team pays more per month as seats are added, while Boltcall stays flat but caps usage with the credit pool. The right choice depends on your seat count and on how many calls you handle.',
    },
  },
  competitorWins: [
    c('Lower entry price for a one-seat firm: $400 per seat per month with no setup fee.', 'pricing'),
    c('Unlimited calls on every paid plan, so a busy month does not change the bill.', 'pricing'),
    c('A 7-day free trial.', 'pricing'),
    c('Native Clio and MyCase integrations, with Lawmatics, Google Calendar and Calendly also listed.', 'home', 'pricing'),
    c('States HIPAA and ABA compliance and AES-256 encryption on its pages.', 'home', 'pricing'),
  ],
  boltcallWins: [
    'Speed-to-lead is the product. A new web-form lead with a phone number gets an immediate AI callback from 8am to 9pm in their local time, and missed calls get a text-back. Both are in the Starter plan.',
    'Flat per-firm price that does not grow when you add attorneys or staff.',
    'SMS conversations and a website chat widget are in the same plan from Pro up.',
    'Fixed intake guardrails on every call: AI and recording disclosure, no legal advice, no case assessment, urgent matters flagged to your team.',
  ],
  boltcallLimits: [
    'No staffed humans. Boltcall is AI only. It can transfer a call to your own number if you configure that.',
    'No native Clio, MyCase, Filevine or Lawmatics integration yet. You connect through Zapier, Make or webhooks, and it books into Google Calendar or Cal.com.',
    c('It starts at $549 per month, which is more than LegalClerk.ai for a one-seat firm.', 'pricing'),
    'The credit pool caps usage: about 100 AI voice minutes per month on Starter if spent only on voice.',
    'Each agent runs in English or Spanish, not both on the same call.',
    'Boltcall is newer and has no public review profile on sites like G2 or Capterra to point to.',
  ],
  whoShouldChoose: {
    competitor: [
      'You are a solo attorney or a small team and want the lowest monthly price for inbound call answering.',
      'You want unlimited calls without watching a usage pool.',
      'You need native Clio or MyCase sync.',
    ],
    boltcall: [
      'Your biggest leak is how fast you reach new web-form leads and missed calls.',
      'You have several attorneys or staff and want one flat firm price instead of a per-seat bill.',
      'AI-only intake with an always-on AI and recording disclosure fits your ethics review.',
      'Google Calendar or Cal.com, with Zapier or webhooks for the rest, is enough integration.',
    ],
  },
  legalSpecifics: [
    {
      topic: 'Intake',
      boltcall:
        'Intake scripts for personal injury, family, criminal defense, immigration and estate planning. Flags urgent matters and alerts your team by email. Does not give legal advice, assess a case, or quote fees unless your firm provides them.',
      competitor: c(
        'Legal intake, lead qualification and appointment scheduling for personal injury, family, criminal defense, immigration, real estate and business law.',
        'home',
      ),
    },
    {
      topic: 'Conflict checks',
      boltcall: 'Asks for the names a conflict check needs, first. It does not check them against your client list.',
      competitor: c('Not mentioned on the pages we reviewed.', 'home', 'pricing'),
    },
    {
      topic: 'Practice management',
      boltcall: 'No native Clio, MyCase, Filevine or Lawmatics. Zapier, Make and webhooks. Books into Google Calendar or Cal.com.',
      competitor: c('Clio, MyCase, Lawmatics, Google Calendar and Calendly.', 'home', 'pricing'),
    },
    {
      topic: 'AI and recording disclosure',
      boltcall: 'Every call opens with an AI disclosure and "this call may be recorded". The caller is told the call does not make them a client.',
      competitor: c('We did not find an AI disclosure statement on the pages we reviewed. Ask what callers hear and how recording notices are handled in your state.', 'home', 'pricing'),
    },
    {
      topic: 'Fee structure (Rule 5.4)',
      boltcall: 'Flat plan. No per-case fees and no share of fees.',
      competitor: c('Per-seat monthly price. No per-case fee is listed.', 'pricing'),
    },
    {
      topic: 'Recordings',
      boltcall: 'Recording and transcript for every call.',
      competitor: c('Call summaries and transcripts are listed. The free trial lists call recording deletion.', 'pricing'),
    },
    {
      topic: 'Security statements',
      boltcall: 'Encrypted in transit (TLS 1.2+), sensitive data encrypted at rest (AES-256), role-based access with MFA, a DPA with sub-processor list, no training on calls without consent, data deleted 30 days after termination. Boltcall does not claim SOC 2 or health-information compliance. Details on the law firm security page.',
      competitor: c('States HIPAA and ABA compliance and AES-256 encryption. We did not verify these statements. Ask for the documents.', 'home', 'pricing'),
    },
  ],
  faq: [
    {
      q: 'Is LegalClerk.ai cheaper than Boltcall?',
      a: c('For a one-seat firm, yes. LegalClerk.ai lists $400 per seat per month with unlimited calls. Boltcall starts at $549 per month for the whole firm. With several seats the gap closes, because LegalClerk.ai bills per seat and the pricing page does not define a seat.', 'pricing'),
    },
    {
      q: 'Does LegalClerk.ai call web-form leads back?',
      a: c('We did not find it on the pages we reviewed. Its pages describe inbound call answering. Boltcall calls new web-form leads back right away when the lead gave a phone number.', 'home', 'pricing'),
    },
    {
      q: 'Does Boltcall integrate with Clio or MyCase?',
      a: c('Not natively yet. Boltcall connects through Zapier, Make and webhooks and books into Google Calendar or Cal.com. LegalClerk.ai lists Clio and MyCase.', 'pricing'),
    },
    {
      q: 'Does Boltcall have live human receptionists?',
      a: 'No. Boltcall is AI only. It can transfer a call to your own staff if you set up a number.',
    },
    {
      q: 'Does either one give legal advice?',
      a: 'Boltcall never gives legal advice, assesses a case or promises an outcome. It collects intake details and passes them to your team. Check LegalClerk.ai\'s scripts and terms for its own guardrails.',
    },
    {
      q: 'Who makes this page?',
      a: 'Boltcall. We are one of the two products compared, so check every figure against the linked sources.',
    },
  ],
  methodology: [
    'LegalClerk.ai facts come from its public website pages, read on December 22, 2026. Each one links to the page in Sources. We did not test either product\'s call quality and make no claims about it.',
    'Boltcall facts come from our own product and plan configuration and Terms. We list our limits in the same detail as theirs.',
    'Prices and features verified December 22, 2026. Pricing changes often; check the vendor\'s page before buying. If a figure here is out of date, tell us and we will fix it.',
  ],
  related: [
    { label: 'Boltcall pricing', href: '/pricing' },
    { label: 'Law firm security', href: '/law-firm-security' },
    { label: 'Boltcall vs Smith.ai', href: '/compare/boltcall-vs-smith-ai' },
    { label: 'Smith.ai alternatives for law firms', href: '/compare/smith-ai-alternatives' },
    { label: 'All comparisons', href: '/comparisons' },
  ],
  sources: {
    home: { title: 'LegalClerk.ai home page', url: 'https://legalclerk.ai/' },
    pricing: { title: 'LegalClerk.ai pricing', url: 'https://legalclerk.ai/pricing' },
  },
};

export default legalClerk;
