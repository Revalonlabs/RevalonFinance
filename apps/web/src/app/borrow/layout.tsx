import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Borrow USDC against prediction-market positions',
  description:
    'Borrow USDC against your Polymarket and Kalshi positions without selling. Floor-aware loan-to-value, dynamic risk pricing, signed quotes — Revalon Finance.',
  alternates: { canonical: 'https://app.revalonlabs.xyz/borrow' },
  openGraph: {
    title: 'Borrow USDC — Revalon Finance',
    description:
      'Floor-aware lending against Polymarket and Kalshi positions. Dynamic LTV, signed EIP-712 quotes, instant disbursement.',
    url: 'https://app.revalonlabs.xyz/borrow',
    type: 'website',
  },
};

export default function BorrowLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
