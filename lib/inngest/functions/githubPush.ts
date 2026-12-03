import 'server-only';
import { inngest } from '@/lib/inngest/client';
import { prisma } from '@/lib/prisma';
import { applyGithubPushToProject, findLinkedProjectsForPush } from '@/lib/github/push';

export const githubPushJob = inngest.createFunction(
  {
    id: 'process-github-push-webhook',
    retries: 2,
    triggers: [{ event: 'github/push.received' }],
  },
  async ({ event, step }) => {
    const { deliveryId, repoFullName, commitSha, commitCount, senderId } = event.data as {
      deliveryId: string;
      repoFullName: string;
      commitSha: string;
      commitCount: number;
      senderId?: string;
    };

    const linkedProjects = await step.run('find-linked-projects', () =>
      findLinkedProjectsForPush(repoFullName, senderId),
    );

    for (const proj of linkedProjects) {
      await step.run(`process-project-${proj.id}`, () =>
        applyGithubPushToProject({
          projectId: proj.id,
          userId: proj.userId,
          timezone: proj.timezone,
          repoFullName,
          commitSha,
          commitCount,
        }),
      );
    }

    await step.run('mark-webhook-processed', async () => {
      await prisma.webhookEvent.update({
        where: { deliveryId },
        data: { processedAt: new Date() },
      });
    });

    return { processedProjects: linkedProjects.length };
  },
);
