import 'server-only';
import { unstable_cache } from 'next/cache';

interface MemoryCacheEntry<T> {
  value: T;
  expiresAt: number;
}

const memoryCache = new Map<string, MemoryCacheEntry<unknown>>();
const inFlightMemoryLoads = new Map<string, Promise<unknown>>();

/**
 * Clears in-memory catalog cache entries (or a key prefix).
 */
export function invalidateCatalogMemoryCache(prefix?: string): void {
  if (!prefix) {
    memoryCache.clear();
    return;
  }
  for (const key of Array.from(memoryCache.keys())) {
    if (key.startsWith(prefix)) {
      memoryCache.delete(key);
    }
  }
}

/**
 * Caches semi-static catalog reads across requests via Next.js Data Cache (`unstable_cache`)
 * and deduplicates concurrent in-process callers. Bypasses `unstable_cache` under Vitest.
 */
export async function withCatalogCache<T>(
  keyParts: string[],
  tags: string[],
  revalidateSeconds: number,
  loader: () => Promise<T>,
): Promise<T> {
  if (process.env.VITEST || process.env.NODE_ENV === 'test') {
    return loader();
  }

  const cacheKey = keyParts.join(':');
  const hit = memoryCache.get(cacheKey) as MemoryCacheEntry<T> | undefined;
  const now = Date.now();
  if (hit && now < hit.expiresAt) {
    return hit.value;
  }

  const existingInFlight = inFlightMemoryLoads.get(cacheKey) as Promise<T> | undefined;
  if (existingInFlight) {
    return existingInFlight;
  }

  const runLoad = async (): Promise<T> => {
    try {
      let value: T;
      try {
        const cachedFn = unstable_cache(loader, keyParts, {
          tags,
          revalidate: revalidateSeconds,
        });
        value = await cachedFn();
      } catch {
        // Fallback if called outside Next incremental cache context (e.g. CLI scripts)
        value = await loader();
      }

      memoryCache.set(cacheKey, {
        value,
        expiresAt: Date.now() + revalidateSeconds * 1000,
      });
      return value;
    } finally {
      inFlightMemoryLoads.delete(cacheKey);
    }
  };

  const promise = runLoad();
  inFlightMemoryLoads.set(cacheKey, promise);
  return promise;
}
