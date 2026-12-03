import 'server-only';
import { inngest } from '@/lib/inngest/client';
import { invalidateUserSummaryCache } from '@/lib/cache/userSummaryCache';
import { pollUserLinkedRepoCommits } from '@/lib/github/pollCommits';
import { scanUserGithubRepos } from '@/lib/github/scan';
import { markGithubSyncFinished, markGithubSyncStarted } from '@/lib/github/syncState';

export const githubSyncJob = inngest.createFunction(
  {
    id: 'sync-github-repositories',
    retries: 2,
    triggers: [{ event: 'github/sync.requested' }],
  },
  async ({ event, step }) => {
    const { userId } = event.data as { userId: string };
    await markGithubSyncStarted(userId);

    try {
      const scanRes = await step.run('scan-repositories', () => scanUserGithubRepos(userId));
      const pollRes = await step.run('poll-linked-commits', () =>
        pollUserLinkedRepoCommits(userId, {
          force: true,
          pushedAtByRepo: scanRes.pushedAtByRepo,
        }).catch(() => null),
      );
      invalidateUserSummaryCache(userId);
      return {
        scannedRepos: scanRes.scannedRepos,
        cacheHits: scanRes.cacheHits,
        newCommits: pollRes?.newCommits ?? 0,
        milestonesDetected: pollRes?.milestonesDetected ?? 0,
      };
    } finally {
      await markGithubSyncFinished(userId);
    }
  },
);
