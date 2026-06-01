'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { Loader2, Network } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { useEnsureAmoyChain } from '@/hooks/useEnsureAmoyChain';
import { transitions } from '@/lib/motion';
import { configuredChainLabel } from '@/lib/network';
import { usePrivy } from '@privy-io/react-auth';

/**
 * Surfaces when the wagmi-active wallet is not on the app's configured chain.
 * External wallets often connect on Ethereum mainnet; Privy's connect-time
 * prompt can be declined — this gives a one-click recovery path.
 */
export function WrongNetworkBanner() {
  const { authenticated, ready } = usePrivy();
  const { onAppChain, switching, error, switchToAppChain, message } = useEnsureAmoyChain(
    authenticated && ready,
  );

  const show = authenticated && ready && !onAppChain;

  return (
    <AnimatePresence>
      {show && (
        <motion.div
          initial={{ y: -48, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: -48, opacity: 0 }}
          transition={transitions.modal}
          className="fixed inset-x-0 top-0 z-[60] flex flex-col items-center justify-center gap-2 bg-[#9021f5] px-4 py-3 text-sm font-medium text-white shadow-md sm:flex-row"
          role="alert"
          aria-live="polite"
        >
          <div className="flex items-center gap-2 text-center sm:text-left">
            <Network className="h-4 w-4 shrink-0" aria-hidden />
            <span>{message}</span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="shrink-0 bg-white text-[#9021f5] hover:bg-white/90"
            disabled={switching}
            onClick={() => void switchToAppChain()}
          >
            {switching ? (
              <>
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />
                Switching…
              </>
            ) : (
              `Switch to ${configuredChainLabel()}`
            )}
          </Button>
          {error ? (
            <p className="w-full text-center text-xs text-white/90 sm:text-left">{error}</p>
          ) : null}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
