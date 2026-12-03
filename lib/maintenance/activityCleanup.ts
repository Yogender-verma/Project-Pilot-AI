import 'server-only';
import { getConfig } from '@/lib/config';
import { prisma } from '@/lib/prisma';

export class InvalidRetentionConfigError extends Error {
  constructor(message = 'Invalid ACTIVITIES_RETENTION_DAYS configuration') {
    super(message);
    this.name = 'InvalidRetentionConfigError';
  }
}

export interface PruneActivityDaysResult {
  deleted: number;
  retentionDays: number;
  cutoff: Date;
}

/**
 * Shared ActivityDay pruning helper used by both the Inngest maintenance job
 * (`cleanupEphemeralTablesJob`) and the `/api/cron/cleanup-activities` endpoint.
 * Never deletes ActivityDay rows within `consistency.windowDays` or
 * `githubLimits.activityLookbackDays`.
 */
export async function pruneOldActivityDays(options?: {
  now?: Date;
  requestedRetentionDaysRaw?: string | undefined;
}): Promise<PruneActivityDaysResult> {
  const now = options?.now ?? new Date();
  const [consistency, githubLimits] = await Promise.all([
    getConfig('consistency'),
    getConfig('githubLimits').catch(() => null),
  ]);

  const consistencyWindow = Math.max(1, Number(consistency?.windowDays ?? 1));
  const githubLookback = Math.max(0, Number(githubLimits?.activityLookbackDays ?? 0));
  const minimumRetentionDays = Math.max(1, consistencyWindow, githubLookback);

  const rawEnv =
    options && 'requestedRetentionDaysRaw' in options
      ? options.requestedRetentionDaysRaw
      : process.env.ACTIVITIES_RETENTION_DAYS;

  let requestedRetentionDays = minimumRetentionDays;
  if (rawEnv !== undefined && rawEnv.trim() !== '') {
    requestedRetentionDays = parseInt(rawEnv, 10);
    if (Number.isNaN(requestedRetentionDays) || requestedRetentionDays < 0) {
      throw new InvalidRetentionConfigError();
    }
  }

  const retentionDays = Math.max(requestedRetentionDays, minimumRetentionDays);
  const cutoff = new Date(now);
  cutoff.setDate(cutoff.getDate() - retentionDays);

  const activityResult = await prisma.activityDay.deleteMany({
    where: {
      date: {
        lt: cutoff,
      },
    },
  });

  return {
    deleted: activityResult.count,
    retentionDays,
    cutoff,
  };
}
