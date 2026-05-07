import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Faucet — claim test pUSD, USDC and POL',
  description:
    'Free testnet faucet for Revalon Finance. Claim 1,000 pUSD + 1,000 USDC + a small POL gas drip, then mint mock Polymarket positions on Polygon Amoy.',
  alternates: {
    canonical: 'https://app.revalonlabs.xyz/faucet',
  },
  openGraph: {
    title: 'Revalon Finance Faucet — testnet stablecoins + positions',
    description:
      'Claim test pUSD, USDC, POL gas, and mock Polymarket YES/NO positions in one click. Polygon Amoy testnet.',
    url: 'https://app.revalonlabs.xyz/faucet',
    type: 'website',
  },
  twitter: {
    card: 'summary',
    title: 'Revalon Finance Faucet — testnet stablecoins + positions',
    description:
      'Claim test pUSD, USDC, POL gas, and mock Polymarket YES/NO positions in one click.',
  },
};

export default function FaucetLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
