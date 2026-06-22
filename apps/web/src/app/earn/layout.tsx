import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Earn yield by lending USDC',
  description:
    'Deposit USDC and earn origination fees from Revalon borrowers. Floor APY of 10%, dynamic upside to 12% above 75% utilisation. Minted as rlUSDC.',
  alternates: { canonical: 'https://app.revalonlabs.xyz/earn' },
  openGraph: {
    title: 'Earn yield — Revalon Finance',
    description:
      'Lend USDC into the Revalon pool and earn origination fees from prediction-market-collateralised loans.',
    url: 'https://app.revalonlabs.xyz/earn',
    type: 'website',
  },
};

export default function EarnLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
