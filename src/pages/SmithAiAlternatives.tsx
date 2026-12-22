import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { updateMetaDescription } from '../lib/utils';
import Header from '../components/Header';
import Footer from '../components/Footer';
import FinalCTA, { COMPARISON_CTA } from '../components/FinalCTA';
import GiveawayBar from '../components/GiveawayBar';
import ReadingProgress from '../components/ReadingProgress';
import Breadcrumbs from '../components/Breadcrumbs';
import AnswerBlock from '../components/seo/AnswerBlock';
import { CitedText, DataTable, SourceList } from '../components/compare/LegalComparisonPage';
import type { Cited } from '../data/legalComparisons/types';
import {
  ALTERNATIVES,
  ANSWER,
  DESCRIPTION,
  FAQ,
  GLANCE,
  H1,
  HOW_TO_CHOOSE,
  INTRO,
  METHODOLOGY,
  MODIFIED_DATE,
  PATH,
  PUBLISH_DATE,
  RELATED,
  SOURCES,
  TITLE,
  VERIFIED_LABEL,
} from '../data/legalComparisons/smithAiAlternatives';

const SITE = 'https://boltcall.org';
const textOf = (v: Cited) => (typeof v === 'string' ? v : v.text);

const SmithAiAlternatives: React.FC = () => {
  useEffect(() => {
    window.scrollTo(0, 0);
    document.title = TITLE;
    updateMetaDescription(DESCRIPTION);
    const url = `${SITE}${PATH}`;
    const add = (id: string, json: object) => {
      const s = document.createElement('script');
      s.type = 'application/ld+json';
      s.id = id;
      s.text = JSON.stringify(json);
      document.head.appendChild(s);
      return s;
    };
    const scripts = [
      add('smith-alt-article', {
        '@context': 'https://schema.org',
        '@type': 'Article',
        headline: TITLE,
        description: DESCRIPTION,
        author: { '@type': 'Organization', name: 'Boltcall' },
        publisher: { '@type': 'Organization', name: 'Boltcall', logo: { '@type': 'ImageObject', url: `${SITE}/logo.png` } },
        datePublished: PUBLISH_DATE,
        dateModified: MODIFIED_DATE,
        mainEntityOfPage: { '@type': 'WebPage', '@id': url },
      }),
      add('smith-alt-list', {
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        name: TITLE,
        itemListElement: ALTERNATIVES.map((a, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          name: a.name,
          ...(a.href ? { url: `${SITE}${a.href}` } : {}),
        })),
      }),
      add('smith-alt-faq', {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: FAQ.map((f) => ({
          '@type': 'Question',
          name: f.q,
          acceptedAnswer: { '@type': 'Answer', text: textOf(f.a) },
        })),
      }),
    ];
    return () => scripts.forEach((s) => s.remove());
  }, []);

  return (
    <>
      <GiveawayBar />
      <Header />
      <ReadingProgress />

      <main className="pt-24 min-h-screen bg-white">
        <div className="bg-gradient-to-b from-blue-50 to-white py-12">
          <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
            <Breadcrumbs
              items={[
                { label: 'Home', href: '/' },
                { label: 'Comparisons', href: '/comparisons' },
                { label: 'Smith.ai alternatives', href: PATH },
              ]}
            />
            <h1 className="text-balance text-3xl sm:text-4xl font-bold tracking-tight text-gray-900 mb-4">{H1}</h1>
            <p className="text-sm text-gray-600 mb-2">
              Prices and features verified <time dateTime={MODIFIED_DATE}>{VERIFIED_LABEL}</time>. Pricing changes often; check each vendor&apos;s page before buying.
            </p>
            <p className="text-sm text-gray-600">
              Boltcall makes this page and is one of the eight alternatives, so every competitor fact links to its source.
            </p>
          </div>
        </div>

        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 pb-16">
          <AnswerBlock {...ANSWER} className="bg-blue-50 border border-blue-100 rounded-xl px-5 py-5 mb-8" />

          <div className="space-y-4 text-lg text-gray-700 mb-12">
            {INTRO.map((p) => (
              <p key={p}>{p}</p>
            ))}
          </div>

          <section className="mb-14" aria-labelledby="glance">
            <h2 id="glance" className="scroll-mt-28 text-2xl md:text-3xl font-bold tracking-tight text-gray-900 mb-4">
              At a glance
            </h2>
            <DataTable table={GLANCE} sources={SOURCES} />
          </section>

          <section className="mb-14" aria-labelledby="options">
            <h2 id="options" className="scroll-mt-28 text-2xl md:text-3xl font-bold tracking-tight text-gray-900 mb-6">
              The alternatives
            </h2>
            <ol className="space-y-8">
              {ALTERNATIVES.map((a, i) => (
                <li key={a.name} className="rounded-xl border border-gray-200 p-5 sm:p-6">
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-blue-700 mb-1">{a.type}</p>
                  <h3 className="text-xl font-semibold text-gray-900 mb-2">
                    {i + 1}. {a.name}
                  </h3>
                  <p className="text-gray-700 mb-3">
                    <CitedText value={a.summary} sources={SOURCES} />
                  </p>
                  <ul className="list-disc pl-5 space-y-1.5 text-gray-700">
                    {a.points.map((p, j) => (
                      <li key={j}>
                        <CitedText value={p} sources={SOURCES} />
                      </li>
                    ))}
                  </ul>
                  {a.href && (
                    <p className="mt-4">
                      <Link to={a.href} className="text-blue-700 underline">
                        Boltcall vs {a.name === 'Boltcall' ? 'Smith.ai' : a.name}
                      </Link>
                    </p>
                  )}
                </li>
              ))}
            </ol>
          </section>

          <section className="mb-14" aria-labelledby="choose">
            <h2 id="choose" className="scroll-mt-28 text-2xl md:text-3xl font-bold tracking-tight text-gray-900 mb-4">
              How to choose
            </h2>
            <ul className="list-disc pl-5 space-y-2 text-gray-700">
              {HOW_TO_CHOOSE.map((h) => (
                <li key={h}>{h}</li>
              ))}
            </ul>
          </section>

          <section className="mb-14" aria-labelledby="faq">
            <h2 id="faq" className="scroll-mt-28 text-2xl md:text-3xl font-bold tracking-tight text-gray-900 mb-4">
              Frequently asked questions
            </h2>
            <dl className="space-y-5">
              {FAQ.map((f) => (
                <div key={f.q}>
                  <dt className="font-semibold text-gray-900 mb-1">{f.q}</dt>
                  <dd className="text-gray-700">
                    <CitedText value={f.a} sources={SOURCES} />
                  </dd>
                </div>
              ))}
            </dl>
          </section>

          <section className="mb-14" aria-labelledby="method">
            <h2 id="method" className="scroll-mt-28 text-2xl md:text-3xl font-bold tracking-tight text-gray-900 mb-4">
              How we made this page
            </h2>
            <div className="space-y-3 text-gray-700">
              {METHODOLOGY.map((p) => (
                <p key={p}>{p}</p>
              ))}
              <p>
                Questions or corrections: <Link to="/contact" className="text-blue-700 underline">contact us</Link>.
              </p>
            </div>
          </section>

          <section className="mb-14" aria-labelledby="sources">
            <h2 id="sources" className="scroll-mt-28 text-2xl md:text-3xl font-bold tracking-tight text-gray-900 mb-4">
              Sources
            </h2>
            <SourceList sources={SOURCES} accessed={VERIFIED_LABEL} />
          </section>

          <section className="mb-12 border-t border-gray-200 pt-8">
            <h2 className="text-xl font-bold text-gray-900 mb-3">Related</h2>
            <ul className="grid sm:grid-cols-2 gap-2 text-blue-700">
              {RELATED.map((r) => (
                <li key={r.href}>
                  <Link className="hover:underline" to={r.href}>
                    {r.label}
                  </Link>
                </li>
              ))}
            </ul>
          </section>

          <FinalCTA {...COMPARISON_CTA} />
        </div>
      </main>
      <Footer />
    </>
  );
};

export default SmithAiAlternatives;
