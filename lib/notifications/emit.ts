import 'server-only';
import { prisma } from '@/lib/prisma';

export interface PlatformNotificationInput {
  userId: string;
  title: string;
  message: string;
  type: 'roadmap_ready' | 'milestone_completed' | 'milestone_suggested' | 'project_completed';
  dedupeKey: string;
  link?: string | null;
}

/**
 * Idempotently upserts a platform Notification row scoped to a userId and dedupeKey
 * without any dependency on the legacy Project table.
 */
export async function emitPlatformNotification(input: PlatformNotificationInput) {
  return prisma.notification.upsert({
    where: { dedupeKey: input.dedupeKey },
    update: {
      title: input.title,
      message: input.message,
      type: input.type,
      link: input.link ?? null,
    },
    create: {
      userId: input.userId,
      title: input.title,
      message: input.message,
      type: input.type,
      dedupeKey: input.dedupeKey,
      link: input.link ?? null,
    },
  });
}

/**
 * Lazily syncs platform notifications from UserRoadmap (READY), UserProject (COMPLETED),
 * and UserMilestone (COMPLETED or GitHub-suggested) with zero legacy Project queries.
 */
export async function syncPlatformNotificationsForUser(userId: string) {
  const [roadmaps, projects, milestones] = await Promise.all([
    prisma.userRoadmap.findMany({
      where: { userId, status: 'READY' },
      select: {
        id: true,
        skillsHash: true,
        role: { select: { name: true } },
      },
      take: 10,
    }),
    prisma.userProject.findMany({
      where: { userId, status: 'COMPLETED' },
      select: {
        id: true,
        template: { select: { title: true } },
      },
      take: 20,
    }),
    prisma.userMilestone.findMany({
      where: {
        userProject: { userId },
        OR: [
          { status: 'COMPLETED' },
          { suggested: true, status: { not: 'COMPLETED' } },
        ],
      },
      select: {
        id: true,
        status: true,
        suggested: true,
        userProjectId: true,
        milestoneTemplate: { select: { title: true } },
      },
      orderBy: { id: 'desc' },
      take: 25,
    }),
  ]);

  const pending: PlatformNotificationInput[] = [];

  for (const r of roadmaps) {
    pending.push({
      userId,
      title: 'Roadmap ready',
      message: `Your ${r.role.name} project roadmap is ready.`,
      type: 'roadmap_ready',
      dedupeKey: `roadmap-ready:${r.id}:${r.skillsHash ?? 'initial'}`,
      link: '/dashboard/roadmaps',
    });
  }

  for (const p of projects) {
    pending.push({
      userId,
      title: 'Project completed',
      message: `${p.template.title} reached 100% completion.`,
      type: 'project_completed',
      dedupeKey: `user-project-completed:${p.id}`,
      link: `/dashboard/projects/${p.id}`,
    });
  }

  for (const m of milestones) {
    if (m.status === 'COMPLETED') {
      pending.push({
        userId,
        title: 'Milestone completed',
        message: `Completed "${m.milestoneTemplate.title}".`,
        type: 'milestone_completed',
        dedupeKey: `milestone-completed:${m.id}`,
        link: `/dashboard/projects/${m.userProjectId}`,
      });
    } else if (m.suggested) {
      pending.push({
        userId,
        title: 'GitHub suggested a milestone',
        message: `GitHub push evidence matched "${m.milestoneTemplate.title}". Review and confirm.`,
        type: 'milestone_suggested',
        dedupeKey: `milestone-suggested:${m.id}`,
        link: `/dashboard/projects/${m.userProjectId}`,
      });
    }
  }

  if (pending.length === 0) return;

  await Promise.all(pending.map((item) => emitPlatformNotification(item)));
}
