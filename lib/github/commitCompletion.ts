import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { getLocalDateString } from '@/lib/readiness/pure';
import { emitPlatformNotification } from '@/lib/notifications/emit';
import {
  matchCommitsToMilestones,
  type CommitCandidate,
  type MilestoneCommitTarget,
} from './commitMatch';

export interface ApplyCommitMatchesResult {
  completedCount: number;
  matchedMilestoneIds: string[];
}

/**
 * Matches incoming commits against a linked UserProject's incomplete milestones,
 * auto-completes at most one milestone per commit without overwriting completed ones,
 * records commit SHA/message/date/repo evidence, and updates project progress & ActivityDay.
 */
export async function applyCommitMessageMatchesToProject(params: {
  userId: string;
  userProjectId: string;
  repoFullName: string;
  commits: CommitCandidate[];
  timeZone: string;
  maxExtraSuffixChars: number;
}): Promise<ApplyCommitMatchesResult> {
  const {
    userId,
    userProjectId,
    repoFullName,
    commits,
    timeZone,
    maxExtraSuffixChars,
  } = params;

  const commitsWithMessage = commits.filter((c) => Boolean(c.sha && c.message?.trim()));
  if (commitsWithMessage.length === 0) {
    return { completedCount: 0, matchedMilestoneIds: [] };
  }

  // Ownership check enforced directly in the query (id + userId).
  const project = await prisma.userProject.findFirst({
    where: { id: userProjectId, userId },
    select: {
      id: true,
      startedAt: true,
      milestones: {
        select: {
          id: true,
          status: true,
          milestoneTemplate: {
            select: {
              orderIndex: true,
              commitMessage: true,
            },
          },
        },
        orderBy: { milestoneTemplate: { orderIndex: 'asc' } },
      },
    },
  });

  if (!project || project.milestones.length === 0) {
    return { completedCount: 0, matchedMilestoneIds: [] };
  }

  const targets: MilestoneCommitTarget[] = project.milestones.map((m) => ({
    id: m.id,
    orderIndex: m.milestoneTemplate.orderIndex,
    status: m.status,
    commitMessage: m.milestoneTemplate.commitMessage,
  }));

  const matches = matchCommitsToMilestones(
    commitsWithMessage,
    targets,
    maxExtraSuffixChars,
  );

  if (matches.length === 0) {
    return { completedCount: 0, matchedMilestoneIds: [] };
  }

  const completedMatches: typeof matches = [];
  for (const m of matches) {
    const parsedTs = Date.parse(m.dateStr);
    const completedAtDate = Number.isFinite(parsedTs) ? new Date(parsedTs) : new Date();
    const res = await prisma.userMilestone.updateMany({
      where: {
        id: m.milestoneId,
        userProjectId: project.id,
        userProject: { userId },
        status: { not: 'COMPLETED' },
      },
      data: {
        status: 'COMPLETED',
        source: 'GITHUB',
        suggested: false,
        completedAt: completedAtDate,
        evidence: {
          source: 'GITHUB',
          mode: 'commit_message',
          repoFullName,
          commitSha: m.commitSha,
          message: m.message,
          date: m.dateStr,
          url: `https://github.com/${repoFullName}/commit/${m.commitSha}`,
        } as Prisma.InputJsonValue,
      },
    });
    if (res.count > 0) {
      completedMatches.push(m);
    }
  }

  if (completedMatches.length === 0) {
    return { completedCount: 0, matchedMilestoneIds: [] };
  }

  const existingCompleted = project.milestones.filter(
    (m) => m.status === 'COMPLETED',
  ).length;
  const totalMilestones = project.milestones.length;
  const totalCompleted = Math.min(
    totalMilestones,
    existingCompleted + completedMatches.length,
  );
  const progressPct =
    totalMilestones > 0 ? Math.round((totalCompleted / totalMilestones) * 100) : 0;
  const nextStatus =
    totalMilestones > 0 && totalCompleted === totalMilestones
      ? 'COMPLETED'
      : totalCompleted > 0
        ? 'IN_PROGRESS'
        : 'NOT_STARTED';

  await prisma.userProject.updateMany({
    where: { id: project.id, userId },
    data: {
      progressPct,
      status: nextStatus,
      startedAt: project.startedAt ?? new Date(),
      completedAt: nextStatus === 'COMPLETED' ? new Date() : null,
    },
  });

  const milestonesByDay = new Map<string, number>();
  for (const m of completedMatches) {
    const parsedTs = Date.parse(m.dateStr);
    const dt = Number.isFinite(parsedTs) ? new Date(parsedTs) : new Date();
    const dayIso = getLocalDateString(dt, timeZone);
    milestonesByDay.set(dayIso, (milestonesByDay.get(dayIso) ?? 0) + 1);
  }

  for (const [dayIso, count] of milestonesByDay.entries()) {
    const [y, mo, d] = dayIso.split('-').map(Number);
    const activityDate = new Date(Date.UTC(y, mo - 1, d));
    await prisma.activityDay.upsert({
      where: { userId_date: { userId, date: activityDate } },
      update: { milestones: { increment: count } },
      create: {
        userId,
        date: activityDate,
        commits: 0,
        milestones: count,
      },
    });
  }

  for (const m of completedMatches) {
    await emitPlatformNotification({
      userId,
      title: 'Milestone completed by commit',
      message: `Step ${m.orderIndex} matched commit "${m.message}" in ${repoFullName}.`,
      type: 'milestone_completed',
      dedupeKey: `milestone-completed:${m.milestoneId}`,
      link: `/dashboard/projects/${project.id}`,
    }).catch(() => {});
  }

  if (nextStatus === 'COMPLETED') {
    await emitPlatformNotification({
      userId,
      title: 'Project completed',
      message: 'All 5 milestones completed.',
      type: 'project_completed',
      dedupeKey: `user-project-completed:${project.id}`,
      link: `/dashboard/projects/${project.id}`,
    }).catch(() => {});
  }

  return {
    completedCount: completedMatches.length,
    matchedMilestoneIds: completedMatches.map((m) => m.milestoneId),
  };
}
