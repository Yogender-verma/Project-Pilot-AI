import 'server-only';
import { prisma } from '@/lib/prisma';
import { getAllConfig } from '@/lib/config';
import { withCatalogCache } from '@/lib/cache/catalogCache';
import { parseStoredEvidence } from '@/lib/skills/rebuild';
import {
  computeReadiness,
  computeSkillGap,
  getActivityWindowStartUtc,
  getLocalDateString,
  NoValidDreamRoleError,
  type ReadinessBreakdown,
  type RoleSkillInput,
  type SkillGapResult,
  type UserSkillConfidence,
} from './pure';

export * from './pure';

interface StreakQueryRow {
  current_streak: number;
  longest_streak: number;
}

/**
 * Computes current and longest activity streaks from ActivityDay in a single
 * parameterized PostgreSQL gaps-and-islands query in the user's timezone.
 */
export async function getUserStreak(
  userId: string,
  timeZone: string = 'UTC',
  now: Date = new Date(),
  lookbackDays?: number,
): Promise<{ currentStreak: number; longestStreak: number; todayIso: string }> {
  const todayIso = getLocalDateString(now, timeZone);
  const minDateIso =
    typeof lookbackDays === 'number' && lookbackDays > 0
      ? getActivityWindowStartUtc(lookbackDays, timeZone, now).toISOString().slice(0, 10)
      : '1970-01-01';

  const rows = await prisma.$queryRaw<StreakQueryRow[]>`
    WITH active AS (
      SELECT DISTINCT "date"::date AS d
      FROM "ActivityDay"
      WHERE "userId" = ${userId}
        AND ("commits" > 0 OR "milestones" > 0)
        AND "date"::date >= ${minDateIso}::date
        AND "date"::date <= ${todayIso}::date
    ),
    islands AS (
      SELECT
        d,
        (d - (ROW_NUMBER() OVER (ORDER BY d))::int) AS grp
      FROM active
    ),
    grouped AS (
      SELECT
        grp,
        COUNT(*)::int AS len,
        MAX(d) AS max_d
      FROM islands
      GROUP BY grp
    )
    SELECT
      COALESCE(MAX(len) FILTER (
        WHERE max_d = ${todayIso}::date OR max_d = (${todayIso}::date - 1)
      ), 0)::int AS current_streak,
      COALESCE(MAX(len), 0)::int AS longest_streak
    FROM grouped;
  `;

  const row = rows[0];
  return {
    currentStreak: Number(row?.current_streak ?? 0),
    longestStreak: Number(row?.longest_streak ?? 0),
    todayIso,
  };
}

export interface FullReadinessAssessment {
  roleId: string;
  roleSlug: string;
  roleName: string;
  readiness: ReadinessBreakdown;
  gap: SkillGapResult;
  currentStreak: number;
  longestStreak: number;
}

async function getCachedRoleForReadiness(
  roleId: string | null | undefined,
  revalidateSeconds: number,
) {
  if (!roleId) {
    return null;
  }

  return withCatalogCache(
    ['catalog', 'readiness-role', `id:${roleId}`],
    ['roles-catalog'],
    revalidateSeconds,
    async () => {
      const specific = await prisma.role.findUnique({
        where: { id: roleId },
        include: {
          skills: {
            include: {
              skill: {
                select: { id: true, slug: true, name: true },
              },
            },
          },
          templates: {
            select: { id: true, readinessImpact: true },
          },
        },
      });
      if (!specific || (specific as { isActive?: boolean }).isActive === false) {
        return null;
      }
      return specific;
    },
  );
}

export async function loadReadinessContext(
  userId: string,
  overrideRoleId?: string,
  preloadedUser?: {
    id: string;
    targetRoleId: string | null;
    timezone: string;
    userSkills: Array<{
      skillId: string;
      confidence: number;
      evidence: unknown;
    }>;
    userProjects: Array<{
      templateId: string;
      status: 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED';
      progressPct: number;
    }>;
  },
) {
  const [config, user] = await Promise.all([
    getAllConfig(),
    preloadedUser
      ? Promise.resolve(preloadedUser)
      : prisma.user.findUnique({
          where: { id: userId },
          select: {
            id: true,
            targetRoleId: true,
            timezone: true,
            userSkills: {
              select: {
                skillId: true,
                confidence: true,
                evidence: true,
              },
            },
            userProjects: {
              select: {
                templateId: true,
                status: true,
                progressPct: true,
              },
            },
          },
        }),
  ]);

  if (!user) {
    throw new Error('User not found.');
  }

  const resolvedRoleId = overrideRoleId || user.targetRoleId;
  if (!resolvedRoleId) {
    throw new NoValidDreamRoleError();
  }

  const now = new Date();
  const windowStart = getActivityWindowStartUtc(
    config.consistency.windowDays,
    user.timezone,
    now,
  );
  const streakLookbackDays = Math.max(
    config.consistency.windowDays,
    config.githubLimits.activityLookbackDays,
  );

  const [role, streak, activityDays] = await Promise.all([
    getCachedRoleForReadiness(resolvedRoleId, config.cache.catalogRevalidateSeconds),
    getUserStreak(user.id, user.timezone, now, streakLookbackDays),
    prisma.activityDay.findMany({
      where: {
        userId: user.id,
        date: { gte: windowStart },
      },
      select: { date: true, commits: true, milestones: true },
    }),
  ]);

  if (!role) {
    throw new NoValidDreamRoleError();
  }

  const roleSkills: RoleSkillInput[] = role.skills.map((rs) => ({
    skillId: rs.skillId,
    slug: rs.skill.slug,
    name: rs.skill.name,
    weight: rs.weight,
    isCore: rs.isCore,
  }));

  const userSkillsMap = new Map<string, UserSkillConfidence>();
  for (const us of user.userSkills) {
    const meta = parseStoredEvidence(us.evidence);
    userSkillsMap.set(us.skillId, {
      confidence: us.confidence,
      dismissed: meta.dismissed,
    });
  }

  return {
    config,
    user,
    role,
    roleSkills,
    userSkillsMap,
    activityDays,
    streak,
  };
}

export type ReadinessContext = Awaited<ReturnType<typeof loadReadinessContext>>;

function simulateTemplateImpact(
  ctx: ReadinessContext,
  currentTotal: number,
  templateId: string,
  templateSkillIds: string[],
): number {
  const simulatedSkillsMap = new Map<string, UserSkillConfidence>(ctx.userSkillsMap);
  for (const skillId of templateSkillIds) {
    const existing = simulatedSkillsMap.get(skillId);
    if (!existing || existing.confidence < 1) {
      simulatedSkillsMap.set(skillId, { confidence: 1, dismissed: false });
    }
  }

  const simulatedProjects = ctx.user.userProjects.filter(
    (up) => up.templateId !== templateId,
  );
  simulatedProjects.push({
    templateId,
    status: 'COMPLETED',
    progressPct: 100,
  });

  const simulated = computeReadiness({
    roleSkills: ctx.roleSkills,
    userSkillsMap: simulatedSkillsMap,
    templates: ctx.role.templates,
    userProjects: simulatedProjects,
    activityDays: ctx.activityDays,
    currentStreak: ctx.streak.currentStreak,
    weights: ctx.config.scoreWeights,
    consistencyConfig: ctx.config.consistency,
    todayIso: ctx.streak.todayIso,
  });

  return Math.max(0, simulated.total - currentTotal);
}

/**
 * Computes readiness + gap for userId (filtered strictly by userId) and saves a
 * ReadinessSnapshot only when the total score changed from the latest snapshot.
 */
export async function computeAndSaveReadiness(
  userId: string,
  overrideRoleId?: string,
  options?: { skipSnapshotSave?: boolean; context?: ReadinessContext },
): Promise<FullReadinessAssessment> {
  const ctx = options?.context ?? (await loadReadinessContext(userId, overrideRoleId));

  const gap = computeSkillGap(
    ctx.roleSkills,
    ctx.userSkillsMap,
    ctx.config.extractionThresholds.weakBelow,
  );

  const readiness = computeReadiness({
    roleSkills: ctx.roleSkills,
    userSkillsMap: ctx.userSkillsMap,
    templates: ctx.role.templates,
    userProjects: ctx.user.userProjects,
    activityDays: ctx.activityDays,
    currentStreak: ctx.streak.currentStreak,
    weights: ctx.config.scoreWeights,
    consistencyConfig: ctx.config.consistency,
    todayIso: ctx.streak.todayIso,
  });

  if (!options?.skipSnapshotSave) {
    const latest = await prisma.readinessSnapshot.findFirst({
      where: { userId: ctx.user.id, roleId: ctx.role.id },
      orderBy: { createdAt: 'desc' },
      select: { total: true },
    });

    if (!latest || latest.total !== readiness.total) {
      await prisma.readinessSnapshot.create({
        data: {
          userId: ctx.user.id,
          roleId: ctx.role.id,
          total: readiness.total,
          skillsScore: readiness.skillsScore,
          projectsScore: readiness.projectsScore,
          consistencyScore: readiness.consistencyScore,
        },
      });
    }
  }

  return {
    roleId: ctx.role.id,
    roleSlug: ctx.role.slug,
    roleName: ctx.role.name,
    readiness,
    gap,
    currentStreak: ctx.streak.currentStreak,
    longestStreak: ctx.streak.longestStreak,
  };
}

/**
 * Computes exact readiness impacts for many templates in a single DB query batch (zero N+1).
 */
export async function computeProjectImpactsBatch(
  templateIds: string[],
  userId: string,
  preloadedContext?: ReadinessContext,
): Promise<Record<string, number>> {
  const uniqueIds = Array.from(new Set(templateIds));
  if (uniqueIds.length === 0) return {};

  const ctx = preloadedContext ?? (await loadReadinessContext(userId));
  const current = computeReadiness({
    roleSkills: ctx.roleSkills,
    userSkillsMap: ctx.userSkillsMap,
    templates: ctx.role.templates,
    userProjects: ctx.user.userProjects,
    activityDays: ctx.activityDays,
    currentStreak: ctx.streak.currentStreak,
    weights: ctx.config.scoreWeights,
    consistencyConfig: ctx.config.consistency,
    todayIso: ctx.streak.todayIso,
  });

  const allTemplateSkills = await prisma.projectTemplateSkill.findMany({
    where: { projectTemplateId: { in: uniqueIds } },
    select: { projectTemplateId: true, skillId: true },
  });

  const skillsByTemplate = new Map<string, string[]>();
  for (const ts of allTemplateSkills) {
    const list = skillsByTemplate.get(ts.projectTemplateId) ?? [];
    list.push(ts.skillId);
    skillsByTemplate.set(ts.projectTemplateId, list);
  }

  const out: Record<string, number> = {};
  for (const tid of uniqueIds) {
    out[tid] = simulateTemplateImpact(
      ctx,
      current.total,
      tid,
      skillsByTemplate.get(tid) ?? [],
    );
  }
  return out;
}

/**
 * Computes the exact "+X%" readiness delta of completing templateId using the
 * same pure functions (zero hardcoded score deltas).
 */
export async function projectImpact(
  templateId: string,
  userId: string,
): Promise<number> {
  const ctx = await loadReadinessContext(userId);

  const current = computeReadiness({
    roleSkills: ctx.roleSkills,
    userSkillsMap: ctx.userSkillsMap,
    templates: ctx.role.templates,
    userProjects: ctx.user.userProjects,
    activityDays: ctx.activityDays,
    currentStreak: ctx.streak.currentStreak,
    weights: ctx.config.scoreWeights,
    consistencyConfig: ctx.config.consistency,
    todayIso: ctx.streak.todayIso,
  });

  const templateSkills = await prisma.projectTemplateSkill.findMany({
    where: { projectTemplateId: templateId },
    select: { skillId: true },
  });

  return simulateTemplateImpact(
    ctx,
    current.total,
    templateId,
    templateSkills.map((ts) => ts.skillId),
  );
}
