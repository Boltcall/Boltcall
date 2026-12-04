import Footer from '@/components/Footer';
import PendulumWipeHero from '@/components/ui/pendulum-wipe-hero';
import { useEffect } from 'react';

const links = [
  { label: 'AI receptionist', href: '/features/ai-receptionist' },
  { label: 'Instant form reply', href: '/features/instant-form-reply' },
  { label: 'Pricing', href: '/pricing' },
];

const questions = [
  ['MISSED', 'CALLS?'],
  ['NEW', 'LEAD?'],
  ['AFTER', 'HOURS?'],
] as const;

const answers = [
  ['JOBS', 'BOOKED.'],
  ['FAST', 'REPLY.'],
  ['CALLS', 'COVERED.'],
] as const;

export default function BoltcallPendulumDemoPage() {
  useEffect(() => {
    const title = document.title;
    const existing = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
    const robots = existing ?? document.createElement('meta');
    const content = robots.content;

    document.title = 'Speed to Lead Hero Demo | Boltcall';
    robots.name = 'robots';
    robots.content = 'noindex, follow';
    if (!existing) document.head.appendChild(robots);

    return () => {
      document.title = title;
      if (existing) robots.content = content;
      else robots.remove();
    };
  }, []);

  return (
    <>
      <main>
        <PendulumWipeHero
          brand="Boltcall"
          mark="/boltcall_small_logo.webp"
          headline="Turn missed calls into booked jobs"
          questions={questions}
          answers={answers}
          tagline="Answer calls, follow up in seconds, and book more jobs while you're on the job."
          links={links}
          cta={{ label: 'Try the speed-to-lead demo', href: '/demo/speed-to-lead' }}
          booking={{ label: 'Book a call', href: '/book-a-call' }}
        />
      </main>
      <Footer />
    </>
  );
}
