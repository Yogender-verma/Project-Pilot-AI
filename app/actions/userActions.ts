'use server';

import { cache } from 'react';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { getConfig } from '@/lib/config';
import { checkDbRateLimit } from '@/lib/rateLimit';
import { requireAuthenticatedDbUserId } from '@/lib/auth/serverUser';
import { cachedUserSummary, invalidateUserSummaryCache } from '@/lib/cache/userSummaryCache';
import { listActiveRoles, resolveRoleBySlugOrId } from '@/lib/roles';
import { groupActiveSkillCatalog, listActiveSkillCatalogRows } from '@/lib/skills/catalog';
import {
  formatEvidenceSummary,
  parseStoredEvidence,
  rebuildUserSkills,
} from '@/lib/skills/rebuild';
import { computeAndSaveReadiness } from '@/lib/readiness';
import { optionalHttpsUrlSchema } from '@/lib/validation/urls';
import { isValidIanaTimeZone, normalizeIanaTimeZone } from '@/lib/validation/timezone';
import { listUserRoadmapSummaries } from '@/lib/roadmap';

const updateAccountSettingsSchema = z.object({
  fullName: z.string().trim().min(1).max(120).optional(),
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9-]+$/, 'Username must be lowercase alphanumeric and hyphens')
    .min(2)
    .max(40)
    .optional()
    .or(z.literal('')),
  weeklyHours: z.number().int().min(1).max(168).optional(),
  timezone: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .refine(isValidIanaTimeZone, 'Invalid IANA timezone identifier.')
    .optional(),
  githubUrl: z.string().trim().max(300).optional().or(z.literal('')),
  linkedinUrl: z.string().trim().max(300).optional().or(z.literal('')),
  linkedinText: z.string().max(50_000).optional().or(z.literal('')),
  portfolioUrl: optionalHttpsUrlSchema.optional().or(z.literal('')),
  portfolioPublic: z.boolean().optional(),
});

const publicPortfolioUsernameSchema = z.string().trim().min(1).max(64);

async function requireDbUserId(options?: {
  strict?: boolean;
  allowDeleted?: boolean;
}): Promise<string> {
  return requireAuthenticatedDbUserId({
    syncIfMissing: true,
    strict: options?.strict,
    allowDeleted: options?.allowDeleted,
  });
}

export interface UserShellData {
  id: string;
  fullName: string | null;
  username: string | null;
  email: string;
  imageUrl: string | null;
  dreamRole: string | null;
  targetRoleId: string | null;
  targetRoleSlug: string | null;
  targetRoleName: string | null;
  weeklyHours: number | null;
  githubUrl: string | null;
  linkedinUrl: string | null;
  linkedinText: string | null;
  portfolioUrl?: string | null;
  timezone: string;
  onboardingCompleted: boolean;
  portfolioPublic: boolean;
  deletedAt: string | null;
  hasGithub: boolean;
  githubUsername: string | null;
  resumeStatus: string | null;
  roadmapStatus: string | null;
  readinessTotal: number;
  searchableProjects?: Array<{
    id: string;
    title: string;
    description: string;
  }>;
}

/**
 * Returns authenticated user's profile and status summary without legacy Project/Activity queries.
 */
const loadCurrentUserShellPerRequest = cache(async (): Promise<UserShellData> => {
  const userId = await requireDbUserId();
  const cacheConfig = await getConfig('cache');

  return cachedUserSummary(['user-shell'], userId, cacheConfig.userSummarySeconds, async () => {
    const userRow = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        fullName: true,
        username: true,
        email: true,
        imageUrl: true,
        dreamRole: true,
        targetRoleId: true,
        weeklyHours: true,
        githubUrl: true,
        linkedinUrl: true,
        linkedinText: true,
        portfolioUrl: true,
        timezone: true,
        onboardingCompleted: true,
        portfolioPublic: true,
        deletedAt: true,
        connectedAccounts: {
          where: { provider: 'GITHUB' as const },
          select: { username: true },
        },
        resumeProfile: {
          select: { status: true },
        },
        readinessSnapshots: {
          orderBy: { createdAt: 'desc' as const },
          take: 1,
          select: { total: true },
        },
        userRoadmaps: {
          orderBy: { updatedAt: 'desc' as const },
          take: 1,
          select: {
            status: true,
            roleId: true,
            projects: {
              orderBy: { rank: 'asc' as const },
              select: {
                id: true,
                template: {
                  select: { title: true, summary: true },
                },
              },
            },
          },
        },
      },
    });

    if (!userRow) throw new Error('User record not found');

    const role = userRow.targetRoleId
      ? await resolveRoleBySlugOrId(userRow.targetRoleId)
      : null;

    const ghAccount = userRow.connectedAccounts[0] ?? null;
    const latestRoadmap = userRow.userRoadmaps[0] ?? null;

    return {
      id: userRow.id,
      fullName: userRow.fullName,
      username: userRow.username,
      email: userRow.email,
      imageUrl: userRow.imageUrl,
      dreamRole: userRow.dreamRole,
      targetRoleId: userRow.targetRoleId,
      targetRoleSlug: role?.slug ?? null,
      targetRoleName: role?.name ?? null,
      weeklyHours: userRow.weeklyHours,
      githubUrl: userRow.githubUrl,
      linkedinUrl: userRow.linkedinUrl,
      linkedinText: userRow.linkedinText,
      portfolioUrl: userRow.portfolioUrl ?? null,
      timezone: userRow.timezone,
      onboardingCompleted: userRow.onboardingCompleted,
      portfolioPublic: userRow.portfolioPublic,
      deletedAt: userRow.deletedAt ? userRow.deletedAt.toISOString() : null,
      hasGithub: Boolean(ghAccount),
      githubUsername: ghAccount?.username ?? null,
      resumeStatus: userRow.resumeProfile?.status ?? null,
      roadmapStatus: latestRoadmap?.status ?? null,
      readinessTotal: userRow.readinessSnapshots[0]?.total ?? 0,
      searchableProjects: (latestRoadmap?.projects ?? []).map((p) => ({
        id: p.id,
        title: p.template.title,
        description: p.template.summary,
      })),
    };
  });
});

/**
 * Returns authenticated user's profile and status summary without legacy Project/Activity queries.
 */
export async function getCurrentUserShellAction(): Promise<UserShellData> {
  return loadCurrentUserShellPerRequest();
}

/**
 * Loads user shell, active skill catalog, user skills, resume profile, and active roles
 * in one batched Server Action for /dashboard/settings (with shared auth & userId).
 */
export async function getSettingsBootstrapAction() {
  const [userId, cacheConfig] = await Promise.all([requireDbUserId(), getConfig('cache')]);

  const [shell, catalogRows, roles, userAssets] = await Promise.all([
    getCurrentUserShellAction(),
    listActiveSkillCatalogRows(),
    listActiveRoles(),
    cachedUserSummary(['settings-assets'], userId, cacheConfig.userSummarySeconds, async () => {
      const [userRecord, skillRows, rawRoadmapSummaries] = await Promise.all([
        prisma.user.findUnique({
          where: { id: userId },
          select: {
            resumePath: true,
            resumeUrl: true,
            portfolioPdfPath: true,
            resumeProfile: {
              select: {
                status: true,
                error: true,
                parsedJson: true,
              },
            },
            portfolioProfile: {
              select: {
                status: true,
                error: true,
                parsedJson: true,
              },
            },
          },
        }),
        prisma.userSkill.findMany({
          where: { userId },
          include: {
            skill: {
              select: { id: true, slug: true, name: true, category: true },
            },
          },
          orderBy: [{ confidence: 'desc' }, { addedAt: 'desc' }],
        }),
        listUserRoadmapSummaries(userId, null),
      ]);
      return { userRecord, skillRows, rawRoadmapSummaries };
    }),
  ]);

  const catalog = groupActiveSkillCatalog(catalogRows);
  const skills = userAssets.skillRows
    .map((row) => {
      const meta = parseStoredEvidence(row.evidence);
      return {
        skillId: row.skillId,
        slug: row.skill.slug,
        name: row.skill.name,
        category: row.skill.category,
        source: row.source,
        confidence: row.confidence,
        needsConfirmation: meta.needsConfirmation ?? false,
        dismissed: meta.dismissed ?? false,
        evidence: meta.items,
        evidenceSummary: formatEvidenceSummary(meta.items),
      };
    })
    .filter((s) => !s.dismissed);

  const roadmapSummaries = userAssets.rawRoadmapSummaries.map((summary) => ({
    ...summary,
    isCurrent: Boolean(shell.targetRoleId && summary.roleId === shell.targetRoleId),
  }));

  return {
    shell,
    catalog,
    roles,
    skills,
    roadmapSummaries,
    resumePath: userAssets.userRecord?.resumePath || userAssets.userRecord?.resumeUrl || null,
    resumeProfile: userAssets.userRecord?.resumeProfile ?? null,
    portfolioPdfPath: userAssets.userRecord?.portfolioPdfPath || null,
    portfolioProfile: userAssets.userRecord?.portfolioProfile ?? null,
  };
}

/**
 * Updates authenticated user's settings safely with Zod validation and DB rate limiting.
 */
export async function updateAccountSettingsAction(input: unknown) {
  const userId = await requireDbUserId({ strict: true });

  const parsed = updateAccountSettingsSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false as const,
      error: parsed.error.issues[0]?.message || 'Invalid account settings payload.',
    };
  }

  const rateLimits = await getConfig('rateLimits');
  const rate = await checkDbRateLimit({
    key: `account-settings:${userId}`,
    limit: rateLimits.rebuildMax,
    windowMs: rateLimits.rebuildWindowMs,
  });
  if (!rate.allowed) {
    return {
      success: false as const,
      error: 'Too many profile updates. Please wait a few minutes.',
    };
  }

  const data = parsed.data;
  if (data.username) {
    const conflict = await prisma.user.findFirst({
      where: {
        username: data.username,
        id: { not: userId },
      },
      select: { id: true },
    });
    if (conflict) {
      return { success: false as const, error: 'That username is already taken.' };
    }
  }

  const updatePayload: Record<string, unknown> = {};
  if (data.fullName !== undefined) updatePayload.fullName = data.fullName;
  if (data.username !== undefined) updatePayload.username = data.username || null;
  if (data.weeklyHours !== undefined) {
    updatePayload.weeklyHours = data.weeklyHours;
    updatePayload.dailyStudyTime = data.weeklyHours;
  }
  if (data.timezone !== undefined) updatePayload.timezone = data.timezone;
  if (data.githubUrl !== undefined) updatePayload.githubUrl = data.githubUrl || null;
  if (data.linkedinUrl !== undefined) updatePayload.linkedinUrl = data.linkedinUrl || null;
  if (data.linkedinText !== undefined) updatePayload.linkedinText = data.linkedinText || null;
  if (data.portfolioUrl !== undefined) updatePayload.portfolioUrl = data.portfolioUrl || null;
  if (data.portfolioPublic !== undefined) updatePayload.portfolioPublic = data.portfolioPublic;

  const updated = await prisma.user.update({
    where: { id: userId },
    data: updatePayload,
    select: {
      id: true,
      fullName: true,
      username: true,
      weeklyHours: true,
      timezone: true,
      githubUrl: true,
      linkedinUrl: true,
      portfolioUrl: true,
      portfolioPublic: true,
    },
  });

  if (data.linkedinText !== undefined) {
    await rebuildUserSkills(userId, { useAi: false });
    await computeAndSaveReadiness(userId);
  }

  invalidateUserSummaryCache(userId);

  return { success: true as const, user: updated };
}

/**
 * Automatically stores the user's browser IANA timezone (default UTC) when changed.
 */
export async function syncBrowserTimezoneAction(rawTimeZone: string) {
  const userId = await requireDbUserId();
  const timezone = normalizeIanaTimeZone(rawTimeZone, 'UTC');

  const existing = await prisma.user.findUnique({
    where: { id: userId },
    select: { timezone: true },
  });
  if (!existing || existing.timezone === timezone) {
    return { updated: false as const, timezone: existing?.timezone ?? timezone };
  }

  await prisma.user.update({
    where: { id: userId },
    data: { timezone },
  });
  invalidateUserSummaryCache(userId);
  return { updated: true as const, timezone };
}

export interface PublicPortfolioV2 {
  fullName: string;
  username: string;
  imageUrl: string | null;
  targetRoleName: string;
  githubUrl: string | null;
  linkedinUrl: string | null;
  readiness: {
    total: number;
    skillsScore: number;
    projectsScore: number;
    consistencyScore: number;
  };
  skills: Array<{
    slug: string;
    name: string;
    category: string | null;
    confidence: number;
  }>;
  projects: Array<{
    id: string;
    title: string;
    summary: string;
    level: string;
    status: string;
    progressPct: number;
    repoFullName: string | null;
    completedAt: string | null;
  }>;
}

/**
 * Public profiles are disabled; returns null without exposing any user data.
 */
export async function getPublicPortfolioDataV2(
  usernameInput: string,
): Promise<PublicPortfolioV2 | null> {
  void usernameInput;
  void publicPortfolioUsernameSchema;
  return null;
}

/**
 * Updates the authenticated user's profile avatar URL/data URI.
 */
export async function updateProfileAvatarAction(imageUrl: string) {
  const parsed = z.string().trim().min(1).max(2_000_000).safeParse(imageUrl);
  if (!parsed.success) {
    return { success: false as const, error: 'Invalid avatar image payload.' };
  }

  const userId = await requireDbUserId({ strict: true });
  await prisma.user.update({
    where: { id: userId },
    data: { imageUrl: parsed.data },
  });
  invalidateUserSummaryCache(userId);
  return { success: true as const };
}

/**
 * Flags the authenticated user's account for soft deletion (30-day recovery window).
 */
export async function softDeleteAccountAction() {
  const userId = await requireDbUserId({ strict: true });
  await prisma.user.update({
    where: { id: userId },
    data: { deletedAt: new Date() },
  });
  invalidateUserSummaryCache(userId);
  return { success: true as const };
}

/**
 * Restores a soft-deleted authenticated account.
 */
export async function restoreAccountAction() {
  const userId = await requireDbUserId({ strict: true, allowDeleted: true });
  await prisma.user.update({
    where: { id: userId },
    data: { deletedAt: null },
  });
  invalidateUserSummaryCache(userId);
  return { success: true as const };
}
