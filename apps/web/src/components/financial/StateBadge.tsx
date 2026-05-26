'use client';

/**
 * StateBadge — animated pill that announces the loan/loan-pool state.
 *
 * The pulsing dot is the cue that the loan is still settling — only animates
 * for `active` / `liquidation_*` states, otherwise it's static. AnimatePresence
 * gives every transition between states a soft horizontal slide.
 *
 * Spec reference: §7 Motion — "every badge animates state transitions".
 */
import { AnimatePresence, motion } from 'framer-motion';

import { loanStateColor } from '@/lib/design-tokens';
import { fadeSlideVariants, transitions } from '@/lib/motion';

interface Props {
  state: string;
  label: string;
  className?: string;
}

const PULSING_STATES = new Set(['active', 'pending', 'liquidation_pending', 'liquidation_planned']);

export function StateBadge({ state, label, className }: Props) {
  const color = loanStateColor(state);
  const pulse = PULSING_STATES.has(state);
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.span
        key={state}
        variants={fadeSlideVariants}
        initial="initial"
        animate="animate"
        exit="exit"
        transition={transitions.badge}
        className={
          'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ' +
          (className ?? '')
        }
        style={{
          color,
          borderColor: `color-mix(in srgb, ${color} 35%, transparent)`,
          background: `color-mix(in srgb, ${color} 10%, transparent)`,
        }}
        aria-label={`Status: ${label}`}
      >
        <motion.span
          className="inline-block h-1.5 w-1.5 rounded-full"
          style={{ background: color }}
          animate={pulse ? { opacity: [1, 0.35, 1] } : { opacity: 1 }}
          transition={pulse ? { duration: 1.6, repeat: Infinity, ease: 'easeInOut' } : undefined}
        />
        {label}
      </motion.span>
    </AnimatePresence>
  );
}
