'use client';

import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import clsx from 'clsx';
import { shortHash } from '@/lib/explorer';

/** True when the string is a long on-chain id (address, bytes32, tx hash). */
export function isHexIdentifier(value: string): boolean {
  return /^0x[0-9a-fA-F]{16,}$/.test(value.trim());
}

type HexDisplayProps = {
  value: string | null | undefined;
  /** Characters shown after `0x` on each side (passed to shortHash as prefix/suffix). */
  head?: number;
  tail?: number;
  copy?: boolean;
  className?: string;
};

/**
 * Compact monospace display for condition IDs, loan IDs, hashes — never full-width break-all hex.
 */
export function HexDisplay({
  value,
  head = 8,
  tail = 6,
  copy = true,
  className,
}: HexDisplayProps) {
  const [copied, setCopied] = useState(false);

  if (!value) {
    return <span className={clsx('text-[var(--text-faint)]', className)}>—</span>;
  }

  const display =
    value.length > head + tail + 4 ? shortHash(value, head, tail) : value;

  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    } catch {
      // ignore
    }
  };

  return (
    <span
      className={clsx(
        'inline-flex max-w-full items-center gap-1.5 font-mono text-[13px] text-[var(--text-muted)]',
        className,
      )}
    >
      <span className="truncate" title={value}>
        {display}
      </span>
      {copy ? (
        <button
          type="button"
          onClick={onCopy}
          className="shrink-0 rounded p-0.5 text-[var(--text-faint)] transition-colors hover:text-[var(--text)]"
          aria-label="Copy"
        >
          {copied ? (
            <Check className="h-3.5 w-3.5 text-[var(--green)]" aria-hidden />
          ) : (
            <Copy className="h-3.5 w-3.5" aria-hidden />
          )}
        </button>
      ) : null}
    </span>
  );
}
