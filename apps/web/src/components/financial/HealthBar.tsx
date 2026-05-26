'use client';

/**
 * HealthBar — animated visualisation of a loan's health factor (0..2+).
 *
 * Maps the unbounded health-factor scale to a 0–100% fill width:
 *   HF 0    → 0% (red)
 *   HF 1    → 50% (amber)
 *   HF 2+   → 100% (green)
 *
 * Spring-animated so transitions feel fluid even when the API push delivers
 * a 30% jump between snapshots. Uses tokens.financial.healthFactor for the
 * thresholds so the color scheme stays consistent everywhere.
 */
import { animated, useSpring } from '@react-spring/web';

import { healthColor } from '@/lib/design-tokens';
import { prefersReducedMotion, springs } from '@/lib/motion';

interface Props {
  /** Health factor as a float. 1.0 = at liquidation threshold. */
  value: number;
  /** Optional accessibility label override */
  label?: string;
  className?: string;
}

export function HealthBar({ value, label, className }: Props) {
  const reduced = prefersReducedMotion();
  const clamped = Math.max(0, Math.min(2, Number.isFinite(value) ? value : 0));
  const pct = (clamped / 2) * 100;
  const color = healthColor(clamped);

  const style = useSpring({
    width: `${pct}%`,
    background: color,
    config: springs.financial,
    immediate: reduced,
  });

  return (
    <div
      role="progressbar"
      aria-valuenow={Number.isFinite(value) ? value : 0}
      aria-valuemin={0}
      aria-valuemax={2}
      aria-label={label ?? `Health factor ${clamped.toFixed(2)}`}
      className={
        'relative h-2 w-full overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--text)_8%,transparent)] ' +
        (className ?? '')
      }
    >
      <animated.div style={style} className="h-full rounded-full" />
    </div>
  );
}
