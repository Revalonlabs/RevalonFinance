/**
 * Design Tokens — Single Source of Truth
 *
 * Typed tokens referenced throughout the app. Mirrored to CSS vars in
 * globals.css so Tailwind utility classes (e.g. `text-[var(--text)]`) read the
 * same values.
 *
 * Spec reference: §16 Design Token System. We avoid style-dictionary's
 * generator overhead for v1 — the cost of typing tokens by hand here is low
 * and the values are stable. Migrate to style-dictionary if the surface
 * area outgrows manual maintenance.
 */

export const tokens = {
  color: {
    brand: {
      purple: {
        50: '#f5f0fb',
        100: '#ede4f7',
        200: '#dcc9ef',
        300: '#c4a3e3',
        400: '#a87bd1',
        500: '#9021f5',
        600: '#7c3aed',
        700: '#5b21b6',
        800: '#3b0764',
        900: '#1e1b4b',
      },
    },
    state: {
      safe: { bg: '#d1fae5', text: '#065f46', border: '#059669', solid: '#059669' },
      warning: { bg: '#fef3c7', text: '#92400e', border: '#d97706', solid: '#d97706' },
      danger: { bg: '#fee2e2', text: '#991b1b', border: '#dc2626', solid: '#dc2626' },
      info: { bg: '#dbeafe', text: '#1e40af', border: '#3b82f6', solid: '#3b82f6' },
      muted: { bg: '#f3f4f6', text: '#374151', border: '#9ca3af', solid: '#6b7280' },
    },
    loanState: {
      pending: '#a16207', // amber-700
      active: '#059669', // emerald-600
      overdue: '#d97706', // amber-600
      liquidation_pending: '#dc2626', // red-600
      liquidation_planned: '#dc2626',
      closed_repaid: '#2563eb', // blue-600
      closed_liquidated: '#7c3aed', // purple-600
      closed_bad_debt: '#991b1b', // red-800
    },
  },
  motion: {
    spring: {
      /** number animations (count-up, health bar) — soft, settles quickly */
      financial: { tension: 120, friction: 14 },
      /** layout animations (modal, sheet, drawer) */
      ui: { tension: 200, friction: 20 },
      /** snappy interactions (button press, badge) */
      snappy: { tension: 320, friction: 22 },
    },
    duration: {
      instant: 150,
      fast: 300,
      normal: 600,
      slow: 900,
    },
    /** Respect prefers-reduced-motion — checked at runtime in motion.ts */
    reducedMotionDuration: 0,
  },
  financial: {
    healthFactor: {
      safe: { min: 1.3, color: '#059669' },
      warning: { min: 1.1, color: '#d97706' },
      danger: { min: 0, color: '#dc2626' },
    },
  },
  spacing: {
    /** Sizes harmonised with Tailwind's default scale; here for typed reference */
    xs: '4px',
    sm: '8px',
    md: '16px',
    lg: '24px',
    xl: '32px',
  },
  radius: {
    sm: '4px',
    md: '8px',
    lg: '12px',
    full: '9999px',
  },
} as const;

export type DesignTokens = typeof tokens;

/** Resolve a health-factor numeric to its color from tokens — single source. */
export function healthColor(hf: number): string {
  if (hf >= tokens.financial.healthFactor.safe.min) return tokens.financial.healthFactor.safe.color;
  if (hf >= tokens.financial.healthFactor.warning.min)
    return tokens.financial.healthFactor.warning.color;
  return tokens.financial.healthFactor.danger.color;
}

/** Resolve a loan-state string to its accent color. Used by StateBadge. */
export function loanStateColor(state: string): string {
  return (
    (tokens.color.loanState as Record<string, string>)[state] ?? tokens.color.state.muted.solid
  );
}
