import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Kalshi integration — coming soon',
  description:
    'Borrowing against Kalshi event-market positions is coming soon — via read-only API attestation and a 20% on-chain USDC security deposit. Borrow against Polymarket positions today.',
  alternates: { canonical: 'https://app.revalonlabs.xyz/kalshi' },
  openGraph: {
    title: 'Kalshi integration — coming soon · Revalon Finance',
    description:
      'Borrow against off-chain Kalshi positions via API attestation and an on-chain USDC security deposit. Coming soon.',
    url: 'https://app.revalonlabs.xyz/kalshi',
    type: 'website',
  },
};

export default function KalshiLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
