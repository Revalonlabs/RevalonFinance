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
      ? 'inline-flex items-center gap-1 rounded-full border border-[color-mix(in_srgb,var(--green)_28%,var(--line))] bg-[color-mix(in_srgb,var(--green)_14%,var(--bg-elevated))] px-3 py-1 font-medium text-[var(--green)] transition-colors hover:bg-[color-mix(in_srgb,var(--green)_22%,var(--bg-elevated))]'
      : 'underline decoration-dotted underline-offset-2 text-[var(--green)] hover:opacity-80';
  return (
    <a
      href={txUrl(hash)}
      target="_blank"
      rel="noopener noreferrer"
      className={`${base} mono ${className ?? ''}`}
      aria-label={`View transaction ${hash} on Polygonscan`}
    >
      {text}
      <ExternalLink className="ml-0.5 inline h-3.5 w-3.5 align-[-2px] opacity-80" aria-hidden />
    </a>
  );
}
