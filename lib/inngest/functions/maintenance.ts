import 'server-only';
import { inngest } from '@/lib/inngest/client';
import { prisma } from '@/lib/prisma';
import { getConfig } from '@/lib/config';
import { computeAndSaveReadiness } from '@/lib/readiness';
import { pollUserLinkedRepoCommits } from '@/lib/github';
import { pruneOldActivityDays } from '@/lib/maintenance/activityCleanup';
import { logger } from '@/lib/logger';

export async function runKeepAlivePing() {
  await prisma.$queryRaw`SELECT 1 AS alive`;
  return { alive: true };
}

export async function cleanupEphemeralRecords(now: Date = new Date()) {
  const cacheCfg = await getConfig('cache');
  const webhookCutoff = new Date(now.getTime() - cacheCfg.webhookRetentionDays * 86_400_000);
  const rateLimitCutoff = new Date(now.getTime() - cacheCfg.rateLimitRetentionDays * 86_400_000);

  const [webhooksDeleted, rateLimitsDeleted] = await prisma.$transaction([
    prisma.webhookEvent.deleteMany({
      where: { receivedAt: { lt: webhookCutoff } },
    }),
    prisma.rateLimit.deleteMany({
      where: { windowStart: { lt: rateLimitCutoff } },
    }),
  ]);

  const activityCleanup = await pruneOldActivityDays({ now });

  return {
    webhooksDeleted: webhooksDeleted.count,
    rateLimitsDeleted: rateLimitsDeleted.count,
    activitiesDeleted: activityCleanup.deleted,
    activityRetentionDays: activityCleanup.retentionDays,
  };
}

export const keepAliveCronJob = inngest.createFunction(
  {
    id: 'supabase-keep-alive',
    retries: 1,
    triggers: [{ cron: '0 3 * * *' }],
  },
  async ({ step }) => {
    return step.run('ping-database', () => runKeepAlivePing());
  },
);

export const nightlyReadinessRefreshJob = inngest.createFunction(
  {
    id: 'nightly-readiness-refresh',
    retries: 1,
    triggers: [{ cron: '30 3 * * *' }],
  },
  async ({ step }) => {
    const users = await step.run('list-active-users', async () => {
      return prisma.user.findMany({
        where: {
          deletedAt: null,
          onboardingCompleted: true,
          targetRoleId: { not: null },
        },
        select: { id: true },
        take: 500,
      });
    });

    let refreshed = 0;
    for (let i = 0; i < users.length; i += 25) {
      const batch = users.slice(i, i + 25);
      await step.run(`refresh-batch-${i}`, async () => {
        for (const u of batch) {
          try {
            await pollUserLinkedRepoCommits(u.id, { force: true }).catch(() => null);
            await computeAndSaveReadiness(u.id);
            refreshed += 1;
          } catch (err) {
            logger.warn('Nightly readiness refresh skipped user', {
              userId: u.id,
              error: err instanceof Error ? err.name : 'UnknownError',
            });
          }
        }
      });
    }

    return { refreshed };
  },
);

export const cleanupEphemeralTablesJob = inngest.createFunction(
  {
    id: 'cleanup-ephemeral-tables',
    retries: 1,
    triggers: [{ cron: '0 4 * * *' }],
  },
  async ({ step }) => {
    return step.run('delete-expired-rows', () => cleanupEphemeralRecords());
  },
);
