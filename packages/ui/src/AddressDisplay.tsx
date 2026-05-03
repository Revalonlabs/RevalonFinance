import clsx from 'clsx';
import { useState } from 'react';

export interface AddressDisplayProps {
  address: string | undefined | null;
  /** Show first/last N chars when truncated. */
  truncate?: number;
  /** Optional explorer URL prefix (e.g. https://amoy.polygonscan.com/address/). */
  explorerHref?: string;
  copy?: boolean;
  className?: string;
  monospace?: boolean;
}

export function AddressDisplay({
  address,
  truncate = 6,
  explorerHref,
  copy = true,
  className,
  monospace = true,
}: AddressDisplayProps) {
  const [copied, setCopied] = useState(false);

  if (!address) {
    return (
      <span className={clsx('text-[var(--revalon-text-subtle)]', className)}>—</span>
    );
  }

  const display =
    address.length > truncate * 2 + 2
      ? `${address.slice(0, truncate + 2)}…${address.slice(-truncate)}`
      : address;

  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      // ignore
    }
  };

  return (
    <span className={clsx('inline-flex items-center gap-2', className)}>
      {explorerHref ? (
        <a
          href={explorerHref}
          target="_blank"
          rel="noreferrer"
          className={clsx(
            monospace && 'revalon-mono',
            'underline decoration-[var(--revalon-accent)]/30 hover:decoration-[var(--revalon-accent)]',
          )}
        >
          {display}
        </a>
      ) : (
        <span className={clsx(monospace && 'revalon-mono')}>{display}</span>
      )}
      {copy && (
        <button
          type="button"
          onClick={onCopy}
          aria-label="copy address"
          className="text-[var(--revalon-text-subtle)] hover:text-[var(--revalon-accent)]"
        >
          {copied ? '✓' : '⧉'}
        </button>
      )}
    </span>
  );
}
