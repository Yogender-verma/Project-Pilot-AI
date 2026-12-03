import 'server-only';
import { revalidateTag, unstable_cache } from 'next/cache';

export function userSummaryTag(userId: string): string {
  return `user-summary:${userId}`;
}

function isNextCacheUnavailable(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.message.includes('incrementalCache') || err.message.includes('staticGenerationAsyncStorage'))
  );
}

/**
 * Caches read-mostly per-user summaries in Next.js Data Cache keyed strictly by `userId`.
 * Auth must ALWAYS be verified before calling this helper.
 */
export async function cachedUserSummary<T>(
  keyParts: string[],
  userId: string,
  ttlSeconds: number,
  loader: () => Promise<T>,
): Promise<T> {
  if (process.env.VITEST === 'true' || ttlSeconds <= 0) {
    return loader();
  }

  try {
    const cachedFn = unstable_cache(loader, [...keyParts, userId], {
      revalidate: ttlSeconds,
      tags: [userSummaryTag(userId)],
    });
    return await cachedFn();
  } catch (err) {
    if (isNextCacheUnavailable(err)) {
      return loader();
    }
    throw err;
  }
}

/**
 * Immediately invalidates cached per-user summaries after any user mutation.
 */
export function invalidateUserSummaryCache(userId: string): void {
  if (process.env.VITEST === 'true') return;
  try {
    revalidateTag(userSummaryTag(userId), { expire: 0 });
  } catch (err) {
    if (!isNextCacheUnavailable(err)) {
      console.warn(
        'Failed to invalidate user summary cache:',
        err instanceof Error ? err.name : 'UnknownError',
      );
    }
  }
}
