'use client';

/**
 * AnimatedNumber — count-up animation for any financial number.
 *
 * Uses `react-spring` for cancellable, physics-based interpolation. When a
 * Money value updates, the displayed number tweens from the previous value to
 * the new one in ~600ms with ease-out-cubic. Respects prefers-reduced-motion.
 *
 * Accessibility: the rendered text is the animated mid-tween value (good for
 * sighted users) while aria-label always carries the exact final value so
 * screen readers never read partial numbers.
 *
 * Spec reference: §7 Motion.
 */

import { animated, useSpring } from '@react-spring/web';
import { useEffect, useMemo, useRef } from 'react';

import { USDC_SCALE } from '@revalon/types';

import { Money } from '@/lib/models/money';
import { prefersReducedMotion } from '@/lib/motion';

interface Props {
  value: Money | number | string | bigint;
  /** display decimals — defaults to 2 */
  decimals?: number;
  /** Prepended to the formatted number, e.g. "$" */
  prefix?: string;
  /** Appended to the formatted number, e.g. " USDC" */
  suffix?: string;
  /** Tween duration (ms). Set to 0 to disable animation. */
  duration?: number;
  /** strip trailing-zero decimals */
  compact?: boolean;
  /** group thousands with commas */
  commas?: boolean;
  className?: string;
  /** Override the aria-label (otherwise computed from value) */
  'aria-label'?: string;
}

/** Map API atomic strings / bigint micro-units to a JS float for tweening only. */
function toNumber(v: Money | number | string | bigint): number {
  if (v instanceof Money) return v.toNumber();
  if (typeof v === 'number') return v;
  if (typeof v === 'bigint') {
    return Number(v) / Number(USDC_SCALE);
  }
  const s = v.trim();
  if (/^-?\d+$/.test(s)) {
    try {
      return Number(BigInt(s)) / Number(USDC_SCALE);
    } catch {
      return 0;
    }
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

function formatDisplay(n: number, decimals: number, compact: boolean, commas: boolean): string {
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  const fixed = abs.toFixed(decimals);
  const [whole, fracRaw] = fixed.split('.');
  const frac = compact && fracRaw ? fracRaw.replace(/0+$/, '') : fracRaw;
  const wholeFmt = commas ? Number(whole).toLocaleString('en-US') : whole;
  return frac ? `${sign}${wholeFmt}.${frac}` : `${sign}${wholeFmt}`;
}

export function AnimatedNumber({
  value,
  decimals = 2,
  prefix = '',
  suffix = '',
  duration = 600,
  compact = false,
  commas = true,
  className,
  'aria-label': ariaLabel,
}: Props) {
  const numeric = useMemo(() => toNumber(value), [value]);
  const prevRef = useRef(numeric);
  const reduced = useMemo(() => prefersReducedMotion(), []);
  const tween = reduced ? 0 : duration;

  const [spring, api] = useSpring(() => ({
    val: numeric,
    config: {
      duration: tween,
      // ease-out-cubic — feels natural for monotonic count-ups
      easing: (t: number) => 1 - Math.pow(1 - t, 3),
    },
  }));

  useEffect(() => {
    if (prevRef.current === numeric) return;
    if (tween === 0) {
      api.set({ val: numeric });
    } else {
      api.start({
        val: numeric,
        from: { val: prevRef.current },
      });
    }
    prevRef.current = numeric;
  }, [numeric, api, tween]);

  const computedAria =
    ariaLabel ?? `${prefix}${formatDisplay(numeric, decimals, compact, commas)}${suffix}`;

  const text = spring.val.to(
    (n) => `${prefix}${formatDisplay(n, decimals, compact, commas)}${suffix}`,
  );

  return (
    <animated.span className={className} aria-label={computedAria}>
      {text}
    </animated.span>
  );
}
