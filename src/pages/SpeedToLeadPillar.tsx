// @ts-nocheck
import React, { useEffect } from 'react';
import { updateMetaDescription } from '../lib/utils';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Zap, ArrowRight } from 'lucide-react';
import Header from '../components/Header';
import Footer from '../components/Footer';
import GiveawayBar from '../components/GiveawayBar';
import Breadcrumbs from '../components/Breadcrumbs';
import FinalCTA, { BLOG_CTA } from '../components/FinalCTA';

const faqs = [
  {
    q: 'What is speed to lead for a law firm?',
    a: 'It is the time between a potential client contacting your firm, by call, web form or text, and your firm giving a real response. An automatic "we received your message" note does not count.',
  },
  {
    q: 'How fast should a law firm respond to a new inquiry?',
    a: 'Answer calls live where you can, and aim to reply to missed calls, forms and texts within a few minutes with a clear next step. Measure your current times first so the target is grounded in your own intake.',
  },
  {
    q: 'Does a faster response mean more signed clients?',
    a: 'A faster response gets you into the conversation. It does not sign the client by itself. Case fit, the consultation and your follow-through still decide that.',
  },
  {
    q: 'Can an AI system handle legal intake?',
    a: 'It can collect the caller\'s details and book a consultation. It should not give legal advice, assess a case or quote fees. Boltcall does intake only and tells callers it is an AI and that the call is recorded.',
  },
];

const channels = [
  {
    channel: 'Phone call',
    example: 'A man rear-ended this afternoon calls at 9:40 pm.',
    response: 'Answer, take his name and the other parties for the conflict check, and book a consultation.',
  },
  {
    channel: 'Missed call',
    example: 'A mother with a custody hearing coming up hangs up on voicemail.',
    response: 'Text back right away, call her, and flag the date as urgent.',
  },
  {
    channel: 'Web form',
    example: 'A tenant submits an eviction question on Saturday.',
    response: 'Reply while she is still at her screen and offer times, or say plainly that you do not take the matter.',
  },
  {
    channel: 'Text message',
    example: 'Someone asks in Spanish whether the office handles work injuries.',
    response: 'Reply in Spanish, ask one question at a time, and move details to a call.',
  },
];

const steps = [
  { title: 'Answer', body: 'Pick up, or reply in the channel the person used.' },
  { title: 'Screen', body: 'Collect names for the conflict check, the matter type, the location and any deadline.' },
  { title: 'Flag', body: 'Send urgent matters, such as an arrest or a court date days away, to a named person.' },
  { title: 'Book', body: 'Put a consultation on the calendar before the conversation ends.' },
];

const guides = [
  { to: '/blog/speed-to-lead-for-law-firms/', title: 'The operating playbook: measure and fix your response time' },
  { to: '/blog/ai-receptionist-for-law-firms/', title: "AI receptionist buyer's guide for law firms" },
  { to: '/personal-injury/', title: 'Personal injury intake' },
  { to: '/industries/lawyer-answering-service/', title: 'Lawyer answering service' },
  { to: '/blog/never-miss-a-call-after-business-hours', title: 'Never miss a call after business hours' },
  { to: '/speed-to-lead/statistics', title: 'Speed to lead statistics' },
];

const PAGE_TITLE = 'Speed to Lead for Law Firms';
const PAGE_DESCRIPTION =
  'Speed to lead is how fast your law firm responds to a new inquiry. See what a good response looks like by call, missed call, web form and text.';

const reveal = {
  initial: { opacity: 0, y: 20 },
  whileInView: { opacity: 1, y: 0 },
  transition: { duration: 0.5 },
  viewport: { once: true },
  className: 'mb-14',
};

const SpeedToLeadPillar: React.FC = () => {
  useEffect(() => {
    window.scrollTo(0, 0);
    document.title = `${PAGE_TITLE} | Boltcall`;
    updateMetaDescription(PAGE_DESCRIPTION);

    const url = 'https://boltcall.org/speed-to-lead';
    const schemas = [
      {
        '@context': 'https://schema.org',
        '@type': 'Article',
        headline: PAGE_TITLE,
        description: PAGE_DESCRIPTION,
        author: { '@type': 'Organization', name: 'Boltcall' },
        publisher: {
          '@type': 'Organization',
          name: 'Boltcall',
          logo: { '@type': 'ImageObject', url: 'https://boltcall.org/logo.png' },
        },
        datePublished: '2026-04-29',
        dateModified: '2026-12-24',
        url,
        mainEntityOfPage: { '@type': 'WebPage', '@id': url },
        image: { '@type': 'ImageObject', url: 'https://boltcall.org/og-image.png', width: 1200, height: 630 },
      },
      {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: faqs.map((f) => ({
          '@type': 'Question',
          name: f.q,
          acceptedAnswer: { '@type': 'Answer', text: f.a },
        })),
      },
      {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://boltcall.org' },
          { '@type': 'ListItem', position: 2, name: 'Speed to Lead', item: url },
        ],
      },
      {
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        name: PAGE_TITLE,
        speakable: { '@type': 'SpeakableSpecification', cssSelector: ['.speakable-intro'] },
      },
    ];

    const scriptEls = schemas.map((schema) => {
      const el = document.createElement('script');
      el.type = 'application/ld+json';
      el.id = `stl-schema-${Math.random()}`;
      el.text = JSON.stringify(schema);
      document.head.appendChild(el);
      return el;
    });

    return () => scriptEls.forEach((el) => el.remove());
  }, []);

  return (
    <div className="min-h-screen bg-white">
      <GiveawayBar />
      <Header />

      {/* Hero */}
      <section className="relative py-20 overflow-hidden bg-gradient-to-br from-blue-50 to-indigo-100">
        <div className="relative max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
          <Breadcrumbs items={[{ label: 'Home', href: '/' }, { label: 'Speed to Lead' }]} />
          <div className="inline-flex items-center px-3 py-1 rounded-full bg-blue-100 text-blue-800 text-sm font-medium mb-5 mt-4">
            <Zap className="w-4 h-4 mr-1" aria-hidden="true" />
            Legal intake guide
          </div>
          <h1 className="text-4xl md:text-5xl font-bold text-gray-900 mb-5 leading-tight">
            <span className="text-blue-600">Speed to Lead</span> for Law Firms
          </h1>
          <p className="speakable-intro text-lg text-gray-700 mb-6 max-w-3xl leading-relaxed">
            Speed to lead is the time between a potential client contacting your firm and your firm giving a real response.
            It covers calls, missed calls, web forms and texts, during office hours and outside them. The shorter it is, the
            more likely you are to speak with that person while they are still looking for a lawyer.
          </p>
          <div className="flex flex-wrap gap-4">
            <Link
              to="/speed-test"
              className="inline-flex items-center px-5 py-3 bg-blue-600 text-white rounded-lg font-semibold hover:bg-blue-700 transition-colors"
            >
              Test your response speed <ArrowRight className="w-4 h-4 ml-2" aria-hidden="true" />
            </Link>
            <Link
              to="/tools/lawyer-intake-calculator"
              className="inline-flex items-center px-5 py-3 border border-blue-600 text-blue-600 rounded-lg font-semibold hover:bg-blue-50 transition-colors"
            >
              Estimate your intake leak
            </Link>
          </div>
        </div>
      </section>

      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <motion.section id="why-it-matters" {...reveal}>
          <h2 className="text-3xl font-bold text-gray-900 mb-5">Why it matters in legal intake</h2>
          <p className="text-gray-700 text-lg mb-4 leading-relaxed">
            Someone who needs a lawyer often contacts more than one firm. If yours answers tomorrow, the decision may already
            be made. A{' '}
            <a
              href="https://hyperleap.ai/blog/legal-client-intake-statistics-2026"
              target="_blank"
              rel="noopener noreferrer"
              className="text-blue-600 hover:underline"
            >
              Hyperleap summary of a 2025 study of 1,333 law firms
            </a>{' '}
            reports that 26% did not respond to web leads and 35% of calls went unanswered during business hours. That is a
            vendor summary, so treat it as a prompt to check your own numbers.
          </p>
        </motion.section>

        <motion.section id="by-channel" {...reveal}>
          <h2 className="text-3xl font-bold text-gray-900 mb-5">What a fast response looks like by channel</h2>
          <div className="space-y-4">
            {channels.map((row) => (
              <div key={row.channel} className="bg-gray-50 border border-gray-200 rounded-xl p-5">
                <h3 className="text-lg font-semibold text-gray-900 mb-1">{row.channel}</h3>
                <p className="text-gray-600 mb-2">{row.example}</p>
                <p className="text-gray-900">{row.response}</p>
              </div>
            ))}
          </div>
        </motion.section>

        <motion.section id="intake-steps" {...reveal}>
          <h2 className="text-3xl font-bold text-gray-900 mb-5">Four things every first response should do</h2>
          <ol className="space-y-3 list-decimal pl-5 text-lg text-gray-700">
            {steps.map((step) => (
              <li key={step.title}>
                <strong className="text-gray-900">{step.title}.</strong> {step.body}
              </li>
            ))}
          </ol>
        </motion.section>

        <motion.section id="boltcall" {...reveal}>
          <h2 className="text-3xl font-bold text-gray-900 mb-5">Where Boltcall fits</h2>
          <p className="text-gray-700 text-lg mb-4 leading-relaxed">
            <Link to="/" className="text-blue-600 hover:underline">Boltcall</Link> answers calls, missed calls, web forms and
            texts within seconds, 24/7, in English and Spanish. It tells people it is an AI and that the call is recorded,
            collects names for your conflict check, flags urgent matters and books consultations into Google Calendar or
            Cal.com. Other tools connect through Zapier, Make or webhooks. There is no native Clio, MyCase or Filevine
            integration.
          </p>
          <p className="text-gray-700 text-lg leading-relaxed">
            It does intake only: no legal advice, no case assessment, no fee quotes. See{' '}
            <Link to="/pricing" className="text-blue-600 hover:underline">pricing</Link>.
          </p>
        </motion.section>

        <motion.section id="related" {...reveal}>
          <h2 className="text-3xl font-bold text-gray-900 mb-5">Go further</h2>
          <div className="grid sm:grid-cols-2 gap-3">
            {guides.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                className="flex items-start gap-2.5 p-3 border border-gray-200 rounded-lg hover:border-blue-300 hover:bg-blue-50 transition-colors group"
              >
                <ArrowRight className="w-4 h-4 text-blue-500 flex-shrink-0 mt-1 group-hover:text-blue-600" aria-hidden="true" />
                <div className="font-medium text-gray-900 group-hover:text-blue-700 text-sm">{item.title}</div>
              </Link>
            ))}
          </div>
        </motion.section>

        <motion.section id="faq" {...reveal}>
          <h2 className="text-3xl font-bold text-gray-900 mb-7">Frequently Asked Questions</h2>
          <div className="space-y-6">
            {faqs.map((faq) => (
              <div key={faq.q} className="border-b border-gray-200 pb-6 last:border-0">
                <h3 className="text-lg font-semibold text-gray-900 mb-2">{faq.q}</h3>
                <p className="text-gray-700 leading-relaxed">{faq.a}</p>
              </div>
            ))}
          </div>
        </motion.section>
      </div>

      <FinalCTA {...BLOG_CTA} />
      <Footer />
    </div>
  );
};

export default SpeedToLeadPillar;
