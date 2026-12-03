'use client';

import { useCallback, useEffect, useState } from 'react';
import type {
  ActivityHeatmapData,
  getDashboardOverviewAction,
  GithubOverviewSummary,
} from '@/app/actions/dashboardActions';
import type { GithubReposDetail } from '@/app/actions/githubActions';
import type { getMyLearningPathAction } from '@/app/actions/learningActions';
import type { getNotifications } from '@/app/actions/notificationActions';
import type { getRoadmap, getUserProjectDetailsAction } from '@/app/actions/roadmapActions';
import type {
  getAvailableRoles,
  getCareerBootstrapAction,
  getMyReadinessAction,
} from '@/app/actions/roleActions';
import type { listActiveSkillsAction } from '@/app/actions/skillActions';
import type { getSettingsBootstrapAction, UserShellData } from '@/app/actions/userActions';

export interface PilotCacheMap {
  'dashboard-overview': Awaited<ReturnType<typeof getDashboardOverviewAction>>;
  'user-shell': UserShellData;
  'readiness': Awaited<ReturnType<typeof getMyReadinessAction>>;
  'career-bootstrap': Awaited<ReturnType<typeof getCareerBootstrapAction>>;
  'heatmap': ActivityHeatmapData;
  'github-overview': GithubOverviewSummary;
  'github-detail': GithubReposDetail;
  'learning-path': Awaited<ReturnType<typeof getMyLearningPathAction>>;
  'skills-catalog': Awaited<ReturnType<typeof listActiveSkillsAction>>;
  'roles-list': Awaited<ReturnType<typeof getAvailableRoles>>;
  'roadmap': Awaited<ReturnType<typeof getRoadmap>>;
  'settings-bootstrap': Awaited<ReturnType<typeof getSettingsBootstrapAction>>;
  'notifications': Awaited<ReturnType<typeof getNotifications>>;
  [key: `project:${string}`]: Awaited<ReturnType<typeof getUserProjectDetailsAction>>;
}

export type PilotCacheKey = keyof PilotCacheMap;

interface CacheEntry<T> {
  data: T;
  timestamp: number;
}

const dataCache = new Map<string, CacheEntry<unknown>>();
const inFlightRequests = new Map<string, Promise<unknown>>();
const listeners = new Set<(keyPrefix?: string) => void>();
const DEFAULT_TTL_MS = 30_000;

function isBrowserEnv(): boolean {
  return typeof window !== 'undefined';
}

/**
 * Seeds a typed cache entry (e.g. from a batched overview action) so sibling hooks read synchronously.
 * Compile-time checked against PilotCacheMap so incompatible shapes cannot share a key.
 * No-ops during SSR so Node server requests never share or leak user cache across requests or mismatch hydration.
 */
export function seedPilotDataCache<K extends PilotCacheKey>(
  key: K,
  data: PilotCacheMap[K],
): void {
  if (!isBrowserEnv()) return;
  dataCache.set(key, { data, timestamp: Date.now() });
}

/**
 * Notifies active usePilotData hooks to refetch cached server data after a mutation.
 */
export function revalidatePilotData(keyPrefix?: string) {
  if (!isBrowserEnv()) return;
  if (!keyPrefix) {
    dataCache.clear();
    inFlightRequests.clear();
  } else {
    for (const k of Array.from(dataCache.keys())) {
      if (k.startsWith(keyPrefix)) {
        dataCache.delete(k);
      }
    }
    for (const k of Array.from(inFlightRequests.keys())) {
      if (k.startsWith(keyPrefix)) {
        inFlightRequests.delete(k);
      }
    }
  }
  for (const listener of listeners) {
    listener(keyPrefix);
  }
}

export function clearPilotDataCache() {
  dataCache.clear();
  inFlightRequests.clear();
}

/**
 * Seeds a cache entry synchronously during parent initialization so child components
 * using `usePilotData` read SSR-provided data without triggering mount-time Server Actions.
 */
export function useSeedPilotCache<K extends PilotCacheKey>(
  key: K | null,
  initialData: PilotCacheMap[K] | undefined,
  ttlMs = DEFAULT_TTL_MS,
): void {
  useState(() => {
    if (!isBrowserEnv() || !key || initialData === undefined) return false;
    const existing = dataCache.get(key);
    if (!existing || Date.now() - existing.timestamp >= ttlMs) {
      dataCache.set(key, { data: initialData, timestamp: Date.now() });
    }
    return true;
  });
}

/**
 * Client data-fetching hook with in-memory TTL cache, concurrent in-flight deduplication,
 * strict per-key shape typing via PilotCacheMap, and mutation revalidation.
 */
export function usePilotData<K extends PilotCacheKey>(
  key: K | null,
  fetcher: () => Promise<PilotCacheMap[K]>,
  options?: { ttlMs?: number; enabled?: boolean; initialData?: PilotCacheMap[K] },
) {
  const ttlMs = options?.ttlMs ?? DEFAULT_TTL_MS;
  const enabled = (options?.enabled ?? true) && Boolean(key);

  const cached =
    key && isBrowserEnv()
      ? (dataCache.get(key) as CacheEntry<PilotCacheMap[K]> | undefined)
      : undefined;
  const [data, setData] = useState<PilotCacheMap[K] | undefined>(() => {
    if (cached && Date.now() - cached.timestamp < ttlMs) {
      return cached.data;
    }
    if (key && options?.initialData !== undefined) {
      if (isBrowserEnv()) {
        dataCache.set(key, { data: options.initialData, timestamp: Date.now() });
      }
      return options.initialData;
    }
    return cached?.data;
  });
  const [loading, setLoading] = useState<boolean>(() => {
    if (!enabled) return false;
    if (cached) return false;
    return options?.initialData === undefined;
  });
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (force = false) => {
      if (!enabled || !key) {
        setLoading(false);
        return;
      }

      const hit = dataCache.get(key) as CacheEntry<PilotCacheMap[K]> | undefined;
      if (!force && hit && Date.now() - hit.timestamp < ttlMs) {
        setData(hit.data);
        setLoading(false);
        setError(null);
        return;
      }

      if (!hit) setLoading(true);
      setError(null);
      try {
        let promise = !force
          ? (inFlightRequests.get(key) as Promise<PilotCacheMap[K]> | undefined)
          : undefined;
        if (!promise) {
          promise = fetcher().finally(() => {
            inFlightRequests.delete(key);
          });
          inFlightRequests.set(key, promise);
        }
        const result = await promise;
        dataCache.set(key, { data: result, timestamp: Date.now() });
        setData(result);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load data.');
      } finally {
        setLoading(false);
      }
    },
    [enabled, key, fetcher, ttlMs],
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  useEffect(() => {
    if (!enabled || !key) return;
    const onInvalidate = (prefix?: string) => {
      if (!prefix || key.startsWith(prefix)) {
        void load(true);
      }
    };
    listeners.add(onInvalidate);
    return () => {
      listeners.delete(onInvalidate);
    };
  }, [enabled, key, load]);

  const mutate = useCallback(
    (nextData: PilotCacheMap[K]) => {
      if (!key) return;
      dataCache.set(key, { data: nextData, timestamp: Date.now() });
      setData(nextData);
    },
    [key],
  );

  return {
    data,
    loading,
    error,
    refetch: () => load(true),
    mutate,
  };
}
