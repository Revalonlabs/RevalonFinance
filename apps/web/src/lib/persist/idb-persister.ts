/**
 * TanStack Query cache persister backed by IndexedDB (idb-keyval).
 *
 * Spec: prefer idb-keyval over localStorage for the RQ cache — larger
 * quota, async, and survives hard reloads without blocking the main thread.
 */
import { del, get, set } from 'idb-keyval';
import type { Persister, PersistedClient } from '@tanstack/react-query-persist-client';

const DEFAULT_KEY = 'revalon_rq_cache_v1';

export function createIdbPersister(key = DEFAULT_KEY): Persister {
  return {
    persistClient: async (client: PersistedClient) => {
      await set(key, client);
    },
    restoreClient: async () => {
      const restored = await get<PersistedClient>(key);
      return restored ?? undefined;
    },
    removeClient: async () => {
      await del(key);
    },
  };
}
