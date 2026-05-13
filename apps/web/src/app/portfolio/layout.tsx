import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Portfolio — capital dashboard & positions',
  description:
    'Capital dashboard, borrowable base, active loans, and full floor / risk / position leg breakdown for your Polymarket and Kalshi collateral.',
  alternates: { canonical: 'https://app.revalonlabs.xyz/portfolio' },
  openGraph: {
    title: 'Portfolio — Revalon Finance',
    description: 'Floor, risk, and borrow base across your prediction-market positions.',
    url: 'https://app.revalonlabs.xyz/portfolio',
    type: 'website',
  },
};

export default function PortfolioLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
