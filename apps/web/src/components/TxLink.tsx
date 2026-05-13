import { ExternalLink } from 'lucide-react';
import { txUrl, shortHash } from '@/lib/explorer';

type TxLinkProps = {
  hash: string | undefined | null;
  /** Override the rendered label; falls back to a shortened hash. */
  label?: string;
  /** Visual variant — `inline` for body text, `pill` for success cards. */
  variant?: 'inline' | 'pill';
  className?: string;
};

/**
 * Chain-aware transaction link. Renders a Polygonscan / Amoy Polygonscan anchor
 * depending on NEXT_PUBLIC_CHAIN_ID so deposit / loan / faucet success states
 * always link to the right explorer.
 */
export function TxLink({ hash, label, variant = 'inline', className }: TxLinkProps) {
  if (!hash) return null;
  const text = label ?? shortHash(hash);
  const base =
    variant === 'pill'
      ? 'inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-3 py-1 text-emerald-200 hover:bg-emerald-500/25 transition'
      : 'underline decoration-dotted underline-offset-2 hover:text-revalon-200';
  return (
    <a
      href={txUrl(hash)}
      target="_blank"
      rel="noopener noreferrer"
      className={`${base} mono ${className ?? ''}`}
      aria-label={`View transaction ${hash} on Polygonscan`}
    >
      {text}
      <ExternalLink className="ml-1 inline h-3.5 w-3.5 align-[-2px] opacity-70" aria-hidden />
    </a>
  );
}
