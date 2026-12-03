import 'server-only';
import { inngest } from '@/lib/inngest/client';
import { prisma } from '@/lib/prisma';
import { persistRoadmapPlan, prepareRoadmapPlan } from '@/lib/roadmap';

export const generateRoadmapJob = inngest.createFunction(
  {
    id: 'generate-user-roadmap',
    retries: 2,
    triggers: [{ event: 'roadmap/generate.requested' }],
  },
  async ({ event, step }) => {
    const { userId, roleId } = event.data as {
      userId: string;
      roleId?: string;
    };

    const resolvedRoleId = await step.run('mark-generating', async () => {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { targetRoleId: true },
      });
      const rId =
        roleId ||
        user?.targetRoleId ||
        (
          await prisma.role.findFirst({
            where: { isActive: true },
            orderBy: { slug: 'asc' },
            select: { id: true },
          })
        )?.id;

      if (!rId) {
        throw new Error('No active role available for roadmap generation.');
      }

      await prisma.userRoadmap.upsert({
        where: { userId_roleId: { userId, roleId: rId } },
        update: { status: 'GENERATING', error: null },
        create: { userId, roleId: rId, status: 'GENERATING', error: null },
      });

      return rId;
    });

    try {
      const plan = await step.run('select-and-generate-why', async () => {
        return prepareRoadmapPlan(userId, resolvedRoleId);
      });

      const saved = await step.run('persist-roadmap', async () => {
        return persistRoadmapPlan(userId, plan);
      });

      return saved;
    } catch (err) {
      const safeError = err instanceof Error ? err.message : 'Roadmap generation failed.';
      await prisma.userRoadmap.upsert({
        where: { userId_roleId: { userId, roleId: resolvedRoleId } },
        update: { status: 'FAILED', error: safeError },
        create: {
          userId,
          roleId: resolvedRoleId,
          status: 'FAILED',
          error: safeError,
        },
      });
      throw err;
    }
  },
);
