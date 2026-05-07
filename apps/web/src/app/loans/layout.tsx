import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Active and historical loans',
  description:
    'Live health-factor, outstanding debt, and maturity dates across every Revalon loan you have opened.',
  alternates: { canonical: 'https://app.revalonlabs.xyz/loans' },
  openGraph: {
    title: 'Loans — Revalon Finance',
    description:
      'Health-factor monitoring, repayment, and historical loan ledger for Revalon Finance borrowers.',
    url: 'https://app.revalonlabs.xyz/loans',
    type: 'website',
  },
};

export default function LoansLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
