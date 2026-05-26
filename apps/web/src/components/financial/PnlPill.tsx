'use client';

/**
 * PnlPill — colored pill for yield / P&L. Green = up, red = down, grey = flat.
 */
import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';

import { Money } from '@/lib/models/money';

import { AnimatedNumber } from './AnimatedNumber';

interface Props {
  value: Money;
  className?: string;
  /** Optional suffix e.g. " USDC" */
  suffix?: string;
}

export function PnlPill({ value, className, suffix = ' USDC' }: Props) {
  const isPositive = value.isPositive();
  const isNegative = value.isNegative();
  const color = isPositive ? '#059669' : isNegative ? '#dc2626' : '#6b7280';
  const Icon = isPositive ? ArrowUpRight : isNegative ? ArrowDownRight : Minus;
  const sign = isPositive ? '+' : '';
  return (
    <span
      className={
        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ' +
        (className ?? '')
      }
      style={{
        color,
        background: `color-mix(in srgb, ${color} 12%, transparent)`,
      }}
    >
      <Icon className="h-3 w-3" aria-hidden />
      <AnimatedNumber
        value={value.abs()}
        prefix={sign}
        suffix={suffix}
        compact
        aria-label={`${sign}${value.abs().format({ compact: true })}${suffix}`}
      />
    </span>
  );
}
