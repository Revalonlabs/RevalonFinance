/**
 * Shared motion configs. Centralised so every animation reads the same
 * spring physics & duration tokens — change them once here and every
 * AnimatedNumber, HealthBar, StateBadge picks up the new feel.
 */

import type { SpringConfig } from '@react-spring/web';
import type { Transition } from 'framer-motion';

import { tokens } from './design-tokens';

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false;
}

export const springs = {
  financial: tokens.motion.spring.financial satisfies SpringConfig,
  ui: tokens.motion.spring.ui satisfies SpringConfig,
  snappy: tokens.motion.spring.snappy satisfies SpringConfig,
} as const;

export const transitions = {
  /** Standard fade-in. */
  fadeIn: { duration: tokens.motion.duration.fast / 1000, ease: [0.16, 1, 0.3, 1] } as Transition,
  /** Spring transition for modals / drawers. */
  modal: {
    type: 'spring',
    stiffness: tokens.motion.spring.ui.tension,
    damping: tokens.motion.spring.ui.friction,
  } as Transition,
  /** Quick toggle transitions for badges. */
  badge: { duration: tokens.motion.duration.instant / 1000 } as Transition,
} as const;

/** Variants for AnimatePresence wrappers around financial badges. */
export const fadeSlideVariants = {
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -6 },
} as const;

/** Variants for drawer items that pop in from the bottom-right. */
export const txItemVariants = {
  initial: { opacity: 0, y: 16, scale: 0.96 },
  animate: { opacity: 1, y: 0, scale: 1 },
  exit: { opacity: 0, x: 40, scale: 0.95 },
} as const;
