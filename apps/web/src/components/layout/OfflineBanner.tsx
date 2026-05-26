'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { WifiOff } from 'lucide-react';

import { useOnlineStatus } from '@/lib/offline/useOnlineStatus';
import { transitions } from '@/lib/motion';

/**
 * Offline banner — slides in from the top of the viewport when the browser
 * loses connectivity. Critical for tx signing: the user must know
 * immediately that any pending signature cannot be broadcast. We deliberately
 * use role="alert" + aria-live="assertive" so screen readers interrupt
 * whatever they're reading to surface the message.
 *
 * Spec reference: §11 Offline Resilience.
 */
export function OfflineBanner() {
  const online = useOnlineStatus();

  return (
    <AnimatePresence>
      {!online && (
        <motion.div
          initial={{ y: -48, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: -48, opacity: 0 }}
          transition={transitions.modal}
          className="fixed inset-x-0 top-0 z-[60] flex items-center justify-center gap-2 bg-amber-500 px-4 py-2 text-sm font-medium text-black shadow-md"
          role="alert"
          aria-live="assertive"
        >
          <WifiOff className="h-4 w-4 shrink-0" aria-hidden />
          <span className="text-center">
            You&rsquo;re offline. New transactions can&rsquo;t be submitted. Pending transactions
            are saved and will resume when you reconnect.
          </span>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
