import type { Cited, Source, TableData } from './types';

const c = (text: string, ...src: string[]) => ({ text, src });

/** Data for /compare/smith-ai-alternatives. Rendered by src/pages/SmithAiAlternatives.tsx. */
export interface Alternative {
  name: string;
  /** Internal comparison page, when one exists */
  href?: string;
  type: string;
  summary: Cited;
  /** Honest limits or reasons to pick it instead */
  points: Cited[];
}

export const PATH = '/compare/smith-ai-alternatives';
export const TITLE = 'Smith.ai Alternatives for Law Firms: 8 Options Compared (2026)';
export const DESCRIPTION =
  'Eight Smith.ai alternatives for law firms, compared on published pricing, who answers, intake and integrations. AI, human and hybrid options. Sources linked.';
export const H1 = 'Smith.ai alternatives for law firms';
export const PUBLISH_DATE = '2026-12-22';
export const MODIFIED_DATE = '2026-12-22';
export const VERIFIED_LABEL = 'December 22, 2026';

export const ANSWER = {
  query: 'best Smith.ai alternatives for a law firm',
  definition:
    'The main Smith.ai alternatives for law firms are Boltcall, LegalClerk.ai, Lexidesk and CaseGen on the AI side, and Ruby, Abby Connect, Answering Legal and LEX Reception on the live-human side.',
  stat: 'Smith.ai lists AI plans from $50 per month for 25 calls and live-receptionist plans from $300 per month for 30 calls. Boltcall is a flat $549 to $4,997 per month and is built to call new web-form leads back right away.',
  outcome:
    'Pick on what you lose today. Lost cases from slow follow-up on web forms and missed calls point to Boltcall. A need for people on the phone points to Ruby, Abby Connect, Answering Legal or LEX Reception.',
};

export const INTRO = [
  'Firms leave Smith.ai or skip it for a few reasons: per-call billing that moves with volume, add-on charges for booking and conflict checks, or a need for something different, such as an AI that calls web-form leads back or a human-only service.',
  'This page lists eight alternatives. Boltcall makes this page and is one of the eight, so every competitor fact links to its source. Where a vendor does not publish a price, we say so and do not guess.',
];

export const GLANCE: TableData = {
  title: 'Smith.ai and eight alternatives at a glance',
  note: 'Entry prices are what each vendor publishes. Units differ, so a lower number is not always a lower bill.',
  columns: ['Option', 'Type', 'Published entry price'],
  rows: [
    [c('Smith.ai (the baseline)', 'smithAi'), 'AI, human or hybrid', c('AI from $50 per month for 25 calls (Basic), $150 for 75 calls (Pro). Live receptionists from $300 per month for 30 calls.', 'smithAi', 'smithHuman')],
    ['Boltcall', 'AI only, speed-to-lead', '$549 per month flat, free setup. Pro $897, Ultimate $4,997.'],
    ['LegalClerk.ai', 'AI only', c('$400 per seat per month, unlimited calls', 'legalClerk')],
    ['Lexidesk', 'AI only', c('Not published. Quote after a fit call.', 'lexidesk')],
    ['CaseGen', 'AI, built by an attorney', c('Not published. Estimate, then a founder call.', 'caseGen')],
    ['Ruby', 'Live humans', c('$255 per month for 50 receptionist minutes', 'ruby')],
    ['Abby Connect', 'Human, AI or hybrid', c('$164 per month for 50 minutes (Starter)', 'abby')],
    ['Answering Legal', 'Live humans, law firms only', c('Solo plan, $360 per month for 100 minutes', 'answeringLegal')],
    ['LEX Reception', 'Live humans, law firms only', c('Not published. Quoted through a form or by phone.', 'lex')],
  ],
};

export const ALTERNATIVES: Alternative[] = [
  {
    name: 'Boltcall',
    href: '/compare/boltcall-vs-smith-ai',
    type: 'AI-only speed-to-lead software for law firms',
    summary:
      'Boltcall answers calls and texts and calls a new web-form lead back right away, then books the consult. Three flat plans, $549, $897 and $4,997 per month, free setup.',
    points: [
      'Best when the cases you lose are web-form leads and missed calls nobody reached first.',
      'No staffed humans, no native Clio or MyCase yet (Zapier, Make or webhooks), and the credit pool caps usage.',
      'Every call opens with an AI and recording disclosure. It never gives legal advice.',
    ],
  },
  {
    name: 'LegalClerk.ai',
    href: '/compare/boltcall-vs-legalclerk',
    type: 'AI receptionist for law firms',
    summary: c('Per-seat pricing with unlimited calls and no setup fee, plus a 7-day free trial.', 'legalClerk'),
    points: [
      c('$400 per month for one seat with unlimited calls. The pricing page does not define a seat.', 'legalClerk'),
      c('Lists Clio and MyCase integrations. Web-form callback and text messaging are not mentioned on the pages we reviewed.', 'legalClerk'),
    ],
  },
  {
    name: 'Lexidesk',
    href: '/compare/boltcall-vs-lexidesk',
    type: 'AI client intake platform',
    summary: c('Phone and chat intake, outbound callbacks, retainer e-signature and 60+ languages. Month to month.', 'lexidesk'),
    points: [
      c('Strong CRM coverage including Clio Manage, Clio Grow, MyCase and Filevine.', 'lexidesk'),
      c('No published price. You book a fit assessment call to get one.', 'lexidesk'),
    ],
  },
  {
    name: 'CaseGen',
    href: '/compare/boltcall-vs-casegen',
    type: 'AI intake and follow-up built by an attorney',
    summary: c('Inbound intake agent and outbound follow-up agent, with personal injury case-detail intake and treatment tracking.', 'caseGen'),
    points: [
      c('Says a founder is a practicing personal injury attorney. Most firms launch within 14 days.', 'caseGen'),
      c('No published price. An AI discovery call gives an estimate and the founders confirm it.', 'caseGen'),
    ],
  },
  {
    name: 'Ruby',
    href: '/compare/boltcall-vs-ruby',
    type: 'Live human receptionists',
    summary: c('Billed per receptionist minute, from $255 per month for 50 minutes.', 'ruby'),
    points: [c('A person leads every conversation. Choose it if you want people, not AI, answering.', 'ruby')],
  },
  {
    name: 'Abby Connect',
    href: '/compare/boltcall-vs-abby-connect',
    type: 'Human, AI or hybrid answering',
    summary: c('Billed per minute, from $164 per month for 50 minutes on Starter.', 'abby'),
    points: [c('You choose human, AI or both per call type or time of day.', 'abby')],
  },
  {
    name: 'Answering Legal',
    href: '/compare/boltcall-vs-answering-legal',
    type: 'Live receptionists for law firms only',
    summary: c('Solo plan at $360 per month for 100 minutes.', 'answeringLegal'),
    points: [c('Legal-only staff, 24/7, with practice management integrations.', 'answeringLegal')],
  },
  {
    name: 'LEX Reception',
    href: '/compare/boltcall-vs-lex-reception',
    type: 'Live receptionists for law firms only',
    summary: c('Human-only. Prices are quoted through a form or by phone.', 'lex'),
    points: [c('Live receptionists 24/7 and a long list of legal software integrations.', 'lex')],
  },
];

export const HOW_TO_CHOOSE = [
  'You lose cases to slow follow-up on web forms and missed calls: look at Boltcall.',
  'You want a person on the phone: Ruby, Abby Connect, Answering Legal or LEX Reception, or Smith.ai itself.',
  'You want the lowest AI price for a solo attorney: Smith.ai AI plans at low call volume, LegalClerk.ai for unlimited calls, or Boltcall if you need the callback and texting.',
  'You want a custom-built agent wired into Clio: Lexidesk or CaseGen, and get a quote first.',
];

export const FAQ: { q: string; a: Cited }[] = [
  {
    q: 'What is the best Smith.ai alternative for a law firm?',
    a: 'It depends on what you lose today. For slow follow-up on web forms and missed calls, Boltcall. For live humans, Ruby, Abby Connect, Answering Legal or LEX Reception. For the lowest published AI price, compare LegalClerk.ai with the Smith.ai AI plans, which start lower.',
  },
  {
    q: 'Is there a cheaper alternative to Smith.ai?',
    a: c('For a one-seat firm LegalClerk.ai lists $400 per seat per month with unlimited calls. Smith.ai AI plans start lower, at $50 per month for 25 calls. Units differ, so compare your call volume, not the sticker price.', 'legalClerk', 'smithAi'),
  },
  {
    q: 'Which Smith.ai alternative works for personal injury firms?',
    a: c('Boltcall has a personal injury intake script and a speed-to-lead callback. CaseGen lists personal injury case-detail intake and says a founder is a practicing personal injury attorney.', 'caseGen'),
  },
  {
    q: 'Does Boltcall replace Smith.ai?',
    a: 'Only if AI-only is acceptable. Boltcall has no staffed humans. If you need people on the phone, keep Smith.ai or use a human service, and use Boltcall for the web-form callback.',
  },
  {
    q: 'Who makes this page?',
    a: 'Boltcall. We are one of the eight alternatives, so check every figure against the linked sources.',
  },
];

export const METHODOLOGY = [
  'Smith.ai, LegalClerk.ai, Lexidesk and CaseGen facts come from their public pages, read on December 22, 2026. Ruby, Abby Connect and Answering Legal prices were re-checked on December 22, 2026. LEX Reception does not publish prices. Pricing changes often; check the vendor before buying.',
  'We did not test any product\'s call quality and make no claims about it. A vendor that does not publish a price is marked as such.',
];

export const RELATED = [
  { label: 'Boltcall vs Smith.ai', href: '/compare/boltcall-vs-smith-ai' },
  { label: 'Best answering services for law firms', href: '/compare/best-law-firm-answering-services' },
  { label: 'Boltcall pricing', href: '/pricing' },
  { label: 'All comparisons', href: '/comparisons' },
];

export const SOURCES: Record<string, Source> = {
  smithAi: { title: 'Smith.ai AI Receptionist pricing', url: 'https://smith.ai/pricing/ai-receptionist' },
  smithHuman: { title: 'Smith.ai Virtual Receptionist pricing', url: 'https://smith.ai/pricing/receptionists' },
  legalClerk: { title: 'LegalClerk.ai pricing', url: 'https://legalclerk.ai/pricing' },
  lexidesk: { title: 'Lexidesk pricing', url: 'https://lexidesk.ai/pricing' },
  caseGen: { title: 'CaseGen pricing', url: 'https://www.casegen.ai/pricing' },
  ruby: { title: 'Ruby plans and pricing', url: 'https://www.ruby.com/plans-and-pricing/' },
  abby: { title: 'Abby Connect pricing', url: 'https://www.abby.com/pricing/' },
  answeringLegal: { title: 'Answering Legal plans and pricing', url: 'https://www.answeringlegal.com/answering-legal-plans-pricing' },
  lex: { title: 'LEX Reception Plans & Pricing form', url: 'https://www.lexreception.com/register' },
};
