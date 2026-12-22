import type { LegalComparisonData } from './types';
import { boltcallPlansTable } from './boltcall';

const c = (text: string, ...src: string[]) => ({ text, src });

const caseGen: LegalComparisonData = {
  competitor: 'CaseGen',
  path: '/compare/boltcall-vs-casegen',
  slug: 'casegen',
  title: 'Boltcall vs CaseGen for Law Firms: Pricing, Intake & Fit (2026)',
  description:
    'Boltcall vs CaseGen for law firms. Lawyer-built AI intake versus speed-to-lead software, published versus quote-based pricing, integrations, and where each one fits. Sources linked.',
  h1: 'Boltcall vs CaseGen for law firms: pricing, intake and fit',
  publishDate: '2026-12-22',
  modifiedDate: '2026-12-22',
  verifiedLabel: 'December 22, 2026',
  intro: [
    'CaseGen is an AI voice platform for law firms, with an inbound intake agent and an outbound follow-up agent. It says it is built by an attorney, and one of its founders is a practicing personal injury attorney. Boltcall is speed-to-lead software for law firms: it answers calls and texts and calls new web-form leads back right away, on published flat monthly plans.',
    'This page uses only what each company publishes. CaseGen facts link to a numbered source at the bottom. CaseGen does not publish prices, so we do not state one. Check their current pricing with them.',
  ],
  answer: {
    query: 'Boltcall vs CaseGen for a personal injury law firm, which one fits',
    definition:
      'CaseGen is a lawyer-built AI intake and follow-up platform for law firms with quote-based pricing, and Boltcall is speed-to-lead software for law firms with published flat monthly plans.',
    stat: 'CaseGen lists full legal intake, outbound follow-up on incomplete intakes, medical coordination, and 11 integrations, with launch in about 14 days. It does not publish prices. Boltcall publishes $549, $897 and $4,997 per month with free setup and a 5-minute self-serve setup.',
    outcome:
      'Choose CaseGen if you want a lawyer-built system with deep case-detail intake and a guided launch, and you are fine getting a quote first. Look at Boltcall if you want a published flat price and your main leak is slow follow-up on web forms and missed calls. CaseGen figures are footnoted below.',
  },
  glance: [
    {
      label: 'Who answers',
      boltcall: 'AI only. Can transfer to your own staff. No staffed human receptionists.',
      competitor: c('AI inbound agent and AI outbound agent. Flags high-value leads for live transfer to your team.', 'home'),
    },
    {
      label: 'Entry price',
      boltcall: '$549 per month (Starter), free setup',
      competitor: c('Not published. An AI discovery call gives an estimate and the founders confirm it on a follow-up call.', 'pricing'),
    },
    {
      label: 'What you are billed for',
      boltcall: 'A flat monthly price with a shared credit pool for calls, texts and chat (1 AI voice minute = 10 credits)',
      competitor: c('Set per firm from monthly calls, practice areas, CRM and which agents you want.', 'pricing'),
    },
    {
      label: 'New web-form lead',
      boltcall: 'Immediate AI callback, 8am to 9pm in the lead\'s local time, and only if the lead gave a phone number',
      competitor: c('Outbound follow-up on incomplete intakes and lead nurturing is listed.', 'home'),
    },
    {
      label: 'Intake depth',
      boltcall: 'Structured intake scripts per practice area. Does not assess a case.',
      competitor: c('Full legal intake including incident date, injury type, treatment history and insurance information.', 'home'),
    },
    {
      label: 'Native Clio / MyCase',
      boltcall: 'No. Connect through Zapier, Make or webhooks.',
      competitor: c('Yes. Clio, MyCase, Filevine, Lawmatics, Practice Panther, Smokeball, 8am, Zapier, Calendly, LawPay and Google Sheets are listed.', 'home'),
    },
    {
      label: 'Setup',
      boltcall: 'About 5 minutes, self-serve. Free setup.',
      competitor: c('Says most firms are ready to launch within 14 days after a discovery call, development and implementation.', 'home'),
    },
    {
      label: 'Contract',
      boltcall: 'Cancel any time (auto-renews, cancellation at period end). See Terms for refund details.',
      competitor: c('Month to month, no long-term contract.', 'pricing'),
    },
  ],
  pricing: {
    intro:
      'CaseGen does not publish dollar amounts, so there is no honest side-by-side price table. This section shows what each company publishes and leaves the number to a quote.',
    competitorTables: [
      {
        title: 'What CaseGen publishes about price',
        note: c('All items are from the CaseGen pricing page.', 'pricing'),
        columns: ['Item', 'What CaseGen says'],
        rows: [
          ['Dollar amounts', 'Not published'],
          ['How a price is set', 'A 5 to 10 minute estimate with its AI discovery agent, confirmed by the founders on a 30 minute follow-up call'],
          ['Inputs to the price', 'Monthly calls, share of non-new-client calls, practice areas, CRM, integrations, and which agents you want'],
          ['Contract', 'Month to month, no long-term contract'],
        ],
      },
    ],
    boltcallTable: boltcallPlansTable,
  },
  competitorWins: [
    c('Built by an attorney: it says one of its founders is a practicing personal injury attorney, and describes itself as lawyer-owned.', 'home', 'pricing'),
    c('Deep personal injury intake: incident date, injury type, treatment history and insurance details, plus treatment-status tracking with medical providers.', 'home'),
    c('Separate inbound and outbound agents, with persistent follow-up on incomplete intakes.', 'home', 'pricing'),
    c('Photo uploads by text, real-time transcripts, call playback and case summaries.', 'home'),
    c('A long integration list: Clio, MyCase, Filevine, Lawmatics, Practice Panther, Smokeball, 8am, Zapier, Calendly, LawPay and Google Sheets.', 'home'),
    c('A guided launch with a discovery call, development and implementation.', 'home'),
  ],
  boltcallWins: [
    'Published prices. $549, $897 and $4,997 per month with free setup, so you know the cost before a sales call.',
    'Speed-to-lead is the product. A new web-form lead with a phone number gets an immediate AI callback from 8am to 9pm in their local time, and missed calls get a text-back. Both are in the Starter plan.',
    'Self-serve setup in about 5 minutes, without a build phase.',
    'Every call opens with an AI and recording disclosure, and this cannot be switched off in the US.',
  ],
  boltcallLimits: [
    'No staffed humans. Boltcall is AI only. It can transfer a call to your own number if you configure that.',
    'No native Clio, MyCase, Filevine or Lawmatics integration yet. You connect through Zapier, Make or webhooks, and it books into Google Calendar or Cal.com.',
    'No medical-provider coordination and no photo upload by text.',
    'The credit pool caps usage: about 100 AI voice minutes per month on Starter if spent only on voice.',
    'Each agent runs in English or Spanish, not both on the same call.',
    'Boltcall was not built by an attorney and has no public review profile on sites like G2 or Capterra to point to.',
  ],
  whoShouldChoose: {
    competitor: [
      'You are a personal injury firm that wants detailed case-fact intake and medical follow-up.',
      'You want a lawyer-built vendor and a guided launch.',
      'You need native Clio, Filevine, Smokeball or Practice Panther sync.',
      'You are fine booking a call to get a quote.',
    ],
    boltcall: [
      'You want a published flat price and a same-day start.',
      'Your biggest leak is how fast you reach new web-form leads and missed calls.',
      'You want every caller told it is an AI and told the call is recorded, with no way to turn it off.',
      'Google Calendar or Cal.com, with Zapier or webhooks for the rest, is enough integration.',
    ],
  },
  legalSpecifics: [
    {
      topic: 'Intake',
      boltcall:
        'Intake scripts for personal injury, family, criminal defense, immigration and estate planning. Flags urgent matters and alerts your team by email. Does not give legal advice, assess a case, or quote fees unless your firm provides them.',
      competitor: c('Structured questioning for case details, across business, criminal, employment, family, immigration, lemon law, personal injury, real estate and workers\' compensation.', 'home'),
    },
    {
      topic: 'Conflict checks',
      boltcall: 'Asks for the names a conflict check needs, first. It does not check them against your client list.',
      competitor: c('Not mentioned on the pages we reviewed.', 'home', 'pricing'),
    },
    {
      topic: 'Practice management',
      boltcall: 'No native Clio, MyCase, Filevine or Lawmatics. Zapier, Make and webhooks. Books into Google Calendar or Cal.com.',
      competitor: c('Clio, MyCase, Filevine, Lawmatics, Practice Panther, Smokeball, 8am and others.', 'home'),
    },
    {
      topic: 'AI and recording disclosure',
      boltcall: 'Every call opens with an AI disclosure and "this call may be recorded". The caller is told the call does not make them a client.',
      competitor: c('Its home page says most callers cannot tell they are speaking with AI, and that a caller who insists on a human gets a live transfer. Ask what callers hear at the start of a call and how recording notices are handled in your state.', 'home'),
    },
    {
      topic: 'Legal advice',
      boltcall: 'Never gives legal advice, assesses a case or promises an outcome.',
      competitor: c('States it is a software platform to assist with call handling and intake workflows, does not provide legal advice, and cannot guarantee outcomes.', 'pricing'),
    },
    {
      topic: 'Security statements',
      boltcall: 'Encrypted in transit (TLS 1.2+), sensitive data encrypted at rest (AES-256), role-based access with MFA, a DPA with sub-processor list, no training on calls without consent, data deleted 30 days after termination. Boltcall does not claim SOC 2 or health-information compliance. Details on the law firm security page.',
      competitor: c('We did not find SOC 2, HIPAA or other compliance statements on the pages we reviewed. Ask for their documents, especially for personal injury files that include medical records.', 'home', 'pricing'),
    },
  ],
  faq: [
    {
      q: 'How much does CaseGen cost?',
      a: c('CaseGen does not publish a price. Its pricing page says you get an estimate from its AI discovery agent in 5 to 10 minutes, and the founders confirm it on a 30 minute call. Check their current pricing directly.', 'pricing'),
    },
    {
      q: 'How much does Boltcall cost?',
      a: 'Boltcall publishes three flat monthly plans: $549 Starter, $897 Pro and $4,997 Ultimate, with free setup. See the pricing page.',
    },
    {
      q: 'Is CaseGen built by attorneys?',
      a: c('It says it is built by an attorney and that one of its founders is a practicing personal injury attorney. Boltcall is not built by an attorney. It is speed-to-lead software for law firms.', 'home', 'pricing'),
    },
    {
      q: 'Does Boltcall integrate with Clio or Filevine?',
      a: c('Not natively yet. Boltcall connects through Zapier, Make and webhooks and books into Google Calendar or Cal.com. CaseGen lists Clio and Filevine.', 'home'),
    },
    {
      q: 'Do both tell callers they are talking to an AI?',
      a: c('Boltcall opens every call with an AI disclosure and a recording notice, and this cannot be switched off in the US. CaseGen\'s home page says most callers cannot tell they are speaking with AI. Ask CaseGen what callers hear at the start of a call.', 'home'),
    },
    {
      q: 'Who makes this page?',
      a: 'Boltcall. We are one of the two products compared, so check every figure against the linked sources.',
    },
  ],
  methodology: [
    'CaseGen facts come from its public website pages, read on December 22, 2026. Each one links to the page in Sources. We did not test either product\'s call quality and make no claims about it.',
    'CaseGen does not publish prices, so this page states none for it.',
    'Boltcall facts come from our own product and plan configuration and Terms. We list our limits in the same detail as theirs.',
    'Features verified December 22, 2026. If a fact here is out of date, tell us and we will fix it.',
  ],
  related: [
    { label: 'Boltcall pricing', href: '/pricing' },
    { label: 'Personal injury intake', href: '/personal-injury' },
    { label: 'Boltcall vs Smith.ai', href: '/compare/boltcall-vs-smith-ai' },
    { label: 'Smith.ai alternatives for law firms', href: '/compare/smith-ai-alternatives' },
    { label: 'All comparisons', href: '/comparisons' },
  ],
  sources: {
    home: { title: 'CaseGen home page', url: 'https://www.casegen.ai/' },
    pricing: { title: 'CaseGen pricing', url: 'https://www.casegen.ai/pricing' },
  },
};

export default caseGen;
