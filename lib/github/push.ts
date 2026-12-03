import 'server-only';
import { prisma } from '@/lib/prisma';
import { getLocalDateString } from '@/lib/readiness/pure';
import { detectAndSuggestMilestonesForPush } from '@/lib/github/milestones';
import { applyCommitMessageMatchesToProject } from '@/lib/github/commitCompletion';
import { getConfig } from '@/lib/config';
import { rebuildUserSkills } from '@/lib/skills/rebuild';
import { computeAndSaveReadiness } from '@/lib/readiness';
import { isNoValidDreamRoleError } from '@/lib/readiness/pure';

export interface GithubPushCommitInput {
  sha: string;
  message: string;
  timestamp?: string;
}

export interface GithubPushPayloadInput {
  deliveryId: string;
  repoFullName: string;
  commitSha: string;
  commitCount: number;
  senderId?: string;
  commits?: GithubPushCommitInput[];
}

export async function findLinkedProjectsForPush(
  repoFullName: string,
  senderId?: string,
): Promise<Array<{ id: string; userId: string; timezone: string }>> {
  const accountUserIds = senderId
    ? (
        await prisma.connectedAccount.findMany({
          where: { provider: 'GITHUB', providerAccountId: senderId },
          select: { userId: true },
        })
      ).map((a) => a.userId)
    : null;

  const projects = await prisma.userProject.findMany({
    where: {
      repoFullName,
      ...(accountUserIds && accountUserIds.length > 0
        ? { userId: { in: accountUserIds } }
        : {}),
    },
    select: {
      id: true,
      userId: true,
      user: { select: { timezone: true } },
    },
  });

  return projects.map((p) => ({
    id: p.id,
    userId: p.userId,
    timezone: p.user.timezone || 'UTC',
  }));
}

export async function applyGithubPushToProject(params: {
  projectId: string;
  userId: string;
  timezone: string;
  repoFullName: string;
  commitSha: string;
  commitCount: number;
  commits?: GithubPushCommitInput[];
  now?: Date;
}) {
  const {
    projectId,
    userId,
    timezone,
    repoFullName,
    commitSha,
    commitCount,
    commits,
    now = new Date(),
  } = params;

  if (commitCount > 0) {
    const todayIso = getLocalDateString(now, timezone);
    const [y, m, d] = todayIso.split('-').map(Number);
    const activityDate = new Date(Date.UTC(y, m - 1, d));

    await prisma.activityDay.upsert({
      where: { userId_date: { userId, date: activityDate } },
      update: { commits: { increment: commitCount } },
      create: {
        userId,
        date: activityDate,
        commits: commitCount,
        milestones: 0,
      },
    });
  }

  if (commits && commits.length > 0 && typeof prisma.userMilestone?.updateMany === 'function') {
    const githubLimits = await getConfig('githubLimits');
    await applyCommitMessageMatchesToProject({
      userId,
      userProjectId: projectId,
      repoFullName,
      commits: commits.map((c) => ({
        sha: c.sha,
        message: c.message,
        dateStr: c.timestamp || now.toISOString(),
      })),
      timeZone: timezone,
      maxExtraSuffixChars: githubLimits.commitMaxExtraSuffixChars,
    });
  }

  if (commitSha) {
    await detectAndSuggestMilestonesForPush({
      userId,
      userProjectId: projectId,
      repoFullName,
      commitSha,
    });
  }

  await rebuildUserSkills(userId, { useAi: false });
  try {
    await computeAndSaveReadiness(userId);
  } catch (err) {
    if (!isNoValidDreamRoleError(err)) throw err;
  }
}

export async function processGithubPushEvent(payload: GithubPushPayloadInput) {
  const linkedProjects = await findLinkedProjectsForPush(
    payload.repoFullName,
    payload.senderId,
  );

  for (const proj of linkedProjects) {
    await applyGithubPushToProject({
      projectId: proj.id,
      userId: proj.userId,
      timezone: proj.timezone,
      repoFullName: payload.repoFullName,
      commitSha: payload.commitSha,
      commitCount: payload.commitCount,
      commits: payload.commits,
    });
  }

  await prisma.webhookEvent.update({
    where: { deliveryId: payload.deliveryId },
    data: { processedAt: new Date() },
  });

  return { processedProjects: linkedProjects.length };
}
