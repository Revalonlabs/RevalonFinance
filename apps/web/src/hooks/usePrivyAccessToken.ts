'use client';

import { usePrivy } from '@privy-io/react-auth';
import { useEffect, useState } from 'react';
import { isE2eBypassAuth } from '@/lib/e2e';

/**
 * True once Privy reports a non-null access token for this session.
 * Use this to gate API routes that require `Authorization: Bearer` so hooks
 * do not fire before the client can attach a JWT (avoids 401 → stale UI).
 */
export function useHasUsableAccessToken(): boolean {
  const { authenticated, ready, getAccessToken } = usePrivy();
  const [has, setHas] = useState(false);

  useEffect(() => {
    if (!ready || !authenticated) {
      queueMicrotask(() => setHas(false));
      return;
    }
    let alive = true;
    void getAccessToken().then((t) => {
      if (alive) setHas(!!t);
    });
    return () => {
      alive = false;
    };
  }, [authenticated, ready, getAccessToken]);

  if (isE2eBypassAuth()) return true;
  return has;
}
