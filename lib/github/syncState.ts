import 'server-only';
import { prisma } from '@/lib/prisma';
import { getConfig } from '@/lib/config';
import { getFixedWindowBounds } from '@/lib/rateLimit';

const SYNC_KEY_PREFIX = 'gh-sync-active:';

/**
 * Marks a background GitHub sync as active in the RateLimit table so polling clients
 * see `"Syncing..."` across refreshes without adding schema migrations.
 */
export async function markGithubSyncStarted(userId: string): Promise<void> {
  try {
    const githubLimits = await getConfig('githubLimits');
    const ttlMs = githubLimits.syncStatusTtlMs ?? 180_000;
    const { windowStart } = getFixedWindowBounds(ttlMs);
    const key = `${SYNC_KEY_PREFIX}${userId}`;

    if (typeof prisma.rateLimit?.upsert === 'function') {
      await prisma.rateLimit.upsert({
        where: { key_windowStart: { key, windowStart } },
        update: { count: 1 },
        create: { key, windowStart, count: 1 },
      });
    }
  } catch {
    // Non-fatal: sync continues even if status flag persistence is unavailable
  }
}

export async function markGithubSyncFinished(userId: string): Promise<void> {
  try {
    const key = `${SYNC_KEY_PREFIX}${userId}`;
    if (typeof prisma.rateLimit?.deleteMany === 'function') {
      await prisma.rateLimit.deleteMany({ where: { key } });
    }
  } catch {
    // Non-fatal
  }
}

export async function getGithubSyncStatus(userId: string): Promise<'SYNCING' | 'IDLE'> {
  try {
    const githubLimits = await getConfig('githubLimits');
    const ttlMs = githubLimits.syncStatusTtlMs ?? 180_000;
    const cutoff = new Date(Date.now() - ttlMs);
    const key = `${SYNC_KEY_PREFIX}${userId}`;

    if (typeof prisma.rateLimit?.findFirst !== 'function') {
      return 'IDLE';
    }
    const row = await prisma.rateLimit.findFirst({
      where: {
        key,
        windowStart: { gte: cutoff },
        count: { gt: 0 },
      },
      select: { count: true },
    });
    return row ? 'SYNCING' : 'IDLE';
  } catch {
    return 'IDLE';
  }
}
