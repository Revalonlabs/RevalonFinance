/**
 * TanStack Query cache persister backed by IndexedDB (idb-keyval).
 *
 * Spec: prefer idb-keyval over localStorage for the RQ cache — larger
 * quota, async, and survives hard reloads without blocking the main thread.
 */
import { del, get, set } from 'idb-keyval';
import type { Persister, PersistedClient } from '@tanstack/react-query-persist-client';

const DEFAULT_KEY = 'revalon_rq_cache_v1';

function toCloneSafeClient(client: PersistedClient): PersistedClient {
  return JSON.parse(
    JSON.stringify(client, (_key, value) => {
      if (typeof value === 'bigint') return value.toString();
      if (typeof value === 'function' || typeof value === 'symbol') return undefined;
      if (value instanceof Promise) return undefined;
      return value;
    }),
  ) as PersistedClient;
}

export function createIdbPersister(key = DEFAULT_KEY): Persister {
  return {
    persistClient: async (client: PersistedClient) => {
      try {
        await set(key, toCloneSafeClient(client));
      } catch (err) {
        // Never crash route transitions if IndexedDB persistence fails.
        console.warn('[rq-persist] persistClient failed; clearing persisted cache', err);
        await del(key);
      }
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
