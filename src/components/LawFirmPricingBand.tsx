import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';

const PLANS = [
  { name: 'Starter', price: '549' },
  { name: 'Pro', price: '897' },
  { name: 'Ultimate', price: '4997' },
] as const;

/** SoftwareApplication JSON-LD for a law-firm page, with a monthly priceSpecification per plan. */
export function lawFirmSoftwareSchema(name: string, description: string, url: string) {
  return {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name,
    description,
    url,
    applicationCategory: 'BusinessApplication',
    operatingSystem: 'Web',
    audience: { '@type': 'BusinessAudience', audienceType: 'Law firms' },
    provider: { '@type': 'Organization', name: 'Boltcall', url: 'https://boltcall.org' },
    offers: PLANS.map((p) => ({
      '@type': 'Offer',
      name: p.name,
      price: p.price,
      priceCurrency: 'USD',
      url: 'https://boltcall.org/pricing',
      availability: 'https://schema.org/InStock',
      priceSpecification: {
        '@type': 'UnitPriceSpecification',
        price: p.price,
        priceCurrency: 'USD',
        unitText: 'month',
        unitCode: 'MON',
      },
    })),
  };
}

/** Visible price band. Prices match src/components/Pricing.tsx. */
export default function LawFirmPricingBand() {
  return (
    <section aria-label="Pricing" className="border-y border-blue-100 bg-blue-50">
      <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-3 px-4 py-5 sm:flex-row sm:items-center sm:px-6 lg:px-8">
        <p className="text-base font-semibold text-gray-900">
          Flat monthly pricing from $549/mo, free setup.
          <span className="ml-2 font-normal text-gray-600">No per-case fees, no share of your fees.</span>
        </p>
        <Link
          to="/pricing"
          className="inline-flex items-center gap-1.5 rounded-full bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors duration-200 hover:bg-blue-700"
        >
          See plans and pricing <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      </div>
    </section>
  );
}
