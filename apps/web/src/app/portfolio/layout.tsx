import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Portfolio — your prediction market positions',
  description:
    'See the floor, risk, and unsupported decomposition of your Polymarket positions. The borrowable-now figure is what you can borrow against today.',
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
