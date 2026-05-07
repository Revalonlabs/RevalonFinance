import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Borrow against Kalshi positions',
  description:
    'Connect a read-only Kalshi API key and borrow USDC against your CFTC-regulated event-market positions. 20% on-chain security deposit, AES-256 + KMS-encrypted credentials.',
  alternates: { canonical: 'https://app.revalonlabs.xyz/kalshi' },
  openGraph: {
    title: 'Kalshi integration — Revalon Finance',
    description:
      'Borrow against off-chain Kalshi positions via API attestation and an on-chain USDC security deposit.',
    url: 'https://app.revalonlabs.xyz/kalshi',
    type: 'website',
  },
};

export default function KalshiLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
