'use server';

import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { getConfig } from '@/lib/config';
import { checkDbRateLimit } from '@/lib/rateLimit';
import { getSupabaseUser } from '@/lib/supabase/server';
import { AccountDeletedError } from '@/lib/auth/serverUser';
import { syncSupabaseUser } from '@/lib/supabase/syncUser';
import { resolveRoleBySlugOrId, listActiveRoles } from '@/lib/roles';
import { groupActiveSkillCatalog, listActiveSkillCatalogRows } from '@/lib/skills/catalog';
import { rebuildUserSkills, serializeSkillEvidence } from '@/lib/skills/rebuild';
import { computeAndSaveReadiness } from '@/lib/readiness';
import { generateRoadmapForUser } from '@/lib/roadmap';
import { inngest } from '@/lib/inngest/client';
import { optionalHttpsUrlSchema } from '@/lib/validation/urls';
import { normalizeIanaTimeZone } from '@/lib/validation/timezone';

const saveOnboardingSchema = z.object({
  fullName: z.string().trim().min(1, 'Full name is required').max(120),
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9-]+$/, 'Username must be lowercase alphanumeric and hyphens')
    .min(2)
    .max(40)
    .optional()
    .or(z.literal('')),
  targetRoleId: z.string().trim().min(1, 'Please select a target role'),
  manualSkillIds: z.array(z.string().min(1)).max(100).default([]),
  githubUrl: z.string().trim().max(300).optional().or(z.literal('')),
  linkedinUrl: z.string().trim().max(300).optional().or(z.literal('')),
  linkedinText: z.string().max(50_000).optional().or(z.literal('')),
  portfolioUrl: optionalHttpsUrlSchema.optional().or(z.literal('')),
  weeklyHours: z.number().int().min(1).max(168),
  timezone: z.string().trim().max(64).optional(),
  completeOnboarding: z.boolean().default(false),
});

export type SaveOnboardingProfileInput = z.infer<typeof saveOnboardingSchema>;

/**
 * Persists onboarding profile, manual UserSkill rows, targetRoleId, weeklyHours,
 * LinkedIn text, triggers rebuildUserSkills + readiness, and optionally starts roadmap generation.
 */
export async function saveOnboardingProfileAction(input: unknown) {
  const authUser = await getSupabaseUser();
  if (!authUser) throw new Error('Unauthorized');

  const parsed = saveOnboardingSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false as const,
      error: parsed.error.issues[0]?.message || 'Invalid onboarding data.',
    };
  }

  let dbUser = await prisma.user.findUnique({
    where: { authId: authUser.id },
    select: { id: true, onboardingCompleted: true, deletedAt: true },
  });
  if (!dbUser) {
    const synced = await syncSupabaseUser(authUser);
    dbUser = {
      id: synced.id,
      onboardingCompleted: synced.onboardingCompleted,
      deletedAt: synced.deletedAt,
    };
  }
  if (dbUser.deletedAt) {
    throw new AccountDeletedError();
  }
  const userId = dbUser.id;

  const rateLimits = await getConfig('rateLimits');
  const rate = await checkDbRateLimit({
    key: `onboarding-save:${userId}`,
    limit: rateLimits.rebuildMax,
    windowMs: rateLimits.rebuildWindowMs,
  });
  if (!rate.allowed) {
    return {
      success: false as const,
      error: 'Too many save attempts. Please wait a minute and try again.',
    };
  }

  const data = parsed.data;
  const role = await resolveRoleBySlugOrId(data.targetRoleId);
  if (!role) {
    return { success: false as const, error: 'Selected role was not found.' };
  }

  if (data.username) {
    const conflict = await prisma.user.findFirst({
      where: { username: data.username, id: { not: userId } },
      select: { id: true },
    });
    if (conflict) {
      return { success: false as const, error: 'That username is already taken.' };
    }
  }

  const selectedSkills =
    data.manualSkillIds.length > 0
      ? await prisma.skill.findMany({
          where: { id: { in: data.manualSkillIds }, isActive: true },
          select: { id: true, name: true },
        })
      : [];

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: userId },
      data: {
        fullName: data.fullName,
        ...(data.username ? { username: data.username } : {}),
        targetRoleId: role.id,
        dreamRole: role.name,
        skills: selectedSkills.map((s) => s.name),
        githubUrl: data.githubUrl || null,
        linkedinUrl: data.linkedinUrl || null,
        linkedinText: data.linkedinText || null,
        portfolioUrl: data.portfolioUrl || null,
        weeklyHours: data.weeklyHours,
        dailyStudyTime: data.weeklyHours,
        ...(data.timezone !== undefined
          ? { timezone: normalizeIanaTimeZone(data.timezone, 'UTC') }
          : {}),
        ...(data.completeOnboarding ? { onboardingCompleted: true } : {}),
      },
    });

    for (const s of selectedSkills) {
      await tx.userSkill.upsert({
        where: { userId_skillId: { userId, skillId: s.id } },
        update: {
          source: 'MANUAL',
          confidence: 1,
          evidence: serializeSkillEvidence(
            [{ source: 'MANUAL', detail: 'selected during onboarding' }],
            { dismissed: false, needsConfirmation: false },
          ),
        },
        create: {
          userId,
          skillId: s.id,
          source: 'MANUAL',
          confidence: 1,
          evidence: serializeSkillEvidence(
            [{ source: 'MANUAL', detail: 'selected during onboarding' }],
            { dismissed: false, needsConfirmation: false },
          ),
        },
      });
    }
  });

  const skillDiff = await rebuildUserSkills(userId, { useAi: false });
  const assessment = await computeAndSaveReadiness(userId, role.id);

  if (data.completeOnboarding) {
    await prisma.userRoadmap.upsert({
      where: { userId_roleId: { userId, roleId: role.id } },
      update: { status: 'PENDING', error: null },
      create: { userId, roleId: role.id, status: 'PENDING', error: null },
    });

    let dispatched = false;
    if (process.env.INNGEST_EVENT_KEY?.trim()) {
      try {
        await inngest.send({
          name: 'roadmap/generate.requested',
          data: { userId, roleId: role.id },
        });
        dispatched = true;
      } catch {
        // fallback inline below
      }
    }

    if (!dispatched) {
      await generateRoadmapForUser(userId, role.id).catch(() => {});
    }
  }

  return {
    success: true as const,
    roleId: role.id,
    onboardingCompleted: data.completeOnboarding || dbUser.onboardingCompleted,
    skillDiff,
    assessment,
  };
}

/**
 * Loads user shell, active roles, skill catalog, and current resume profile in
 * a single authenticated Server Action so /onboarding never stalls on sequential roundtrips.
 */
export async function getOnboardingBootstrapAction() {
  const authUser = await getSupabaseUser();
  if (!authUser) throw new Error('Unauthorized');

  const userSelect = {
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
    portfolioPdfPath: true,
    timezone: true,
    onboardingCompleted: true,
    portfolioPublic: true,
    deletedAt: true,
    resumePath: true,
    resumeUrl: true,
    connectedAccounts: {
      where: { provider: 'GITHUB' as const },
      select: { username: true },
    },
    resumeProfile: {
      select: { status: true, error: true, parsedJson: true },
    },
    portfolioProfile: {
      select: { status: true, error: true, parsedJson: true },
    },
    readinessSnapshots: {
      orderBy: { createdAt: 'desc' as const },
      take: 1,
      select: { total: true },
    },
    userRoadmaps: {
      orderBy: { updatedAt: 'desc' as const },
      take: 1,
      select: { status: true },
    },
  };

  const [existingUser, roles, allSkills] = await Promise.all([
    prisma.user.findUnique({ where: { authId: authUser.id }, select: userSelect }),
    listActiveRoles(),
    listActiveSkillCatalogRows(),
  ]);

  let userRow = existingUser;
  if (!userRow) {
    const synced = await syncSupabaseUser(authUser);
    userRow = await prisma.user.findUnique({
      where: { id: synced.id },
      select: userSelect,
    });
  }

  if (!userRow) throw new Error('User record not found');
  if (userRow.deletedAt) throw new AccountDeletedError();

  const matchedRole = userRow.targetRoleId
    ? roles.find((r) => r.id === userRow.targetRoleId) ?? null
    : null;

  const { skills: flatSkills, groups: skillGroups } = groupActiveSkillCatalog(allSkills);

  const ghAccount = userRow.connectedAccounts[0] ?? null;

  return {
    shell: {
      id: userRow.id,
      fullName: userRow.fullName,
      username: userRow.username,
      email: userRow.email,
      imageUrl: userRow.imageUrl,
      dreamRole: userRow.dreamRole,
      targetRoleId: userRow.targetRoleId,
      targetRoleSlug: matchedRole?.slug ?? null,
      targetRoleName: matchedRole?.name ?? null,
      weeklyHours: userRow.weeklyHours,
      githubUrl: userRow.githubUrl,
      linkedinUrl: userRow.linkedinUrl,
      linkedinText: userRow.linkedinText,
      portfolioUrl: userRow.portfolioUrl,
      timezone: userRow.timezone,
      onboardingCompleted: userRow.onboardingCompleted,
      portfolioPublic: userRow.portfolioPublic,
      deletedAt: null,
      hasGithub: Boolean(ghAccount),
      githubUsername: ghAccount?.username ?? null,
      resumeStatus: userRow.resumeProfile?.status ?? null,
      roadmapStatus: userRow.userRoadmaps[0]?.status ?? null,
      readinessTotal: userRow.readinessSnapshots[0]?.total ?? 0,
    },
    roles,
    skills: flatSkills,
    skillGroups,
    resumePath: userRow.resumePath || userRow.resumeUrl || null,
    resumeProfile: userRow.resumeProfile
      ? {
          status: userRow.resumeProfile.status,
          error: userRow.resumeProfile.error,
          parsedJson: userRow.resumeProfile.parsedJson,
        }
      : null,
    portfolioPdfPath: userRow.portfolioPdfPath || null,
    portfolioProfile: userRow.portfolioProfile
      ? {
          status: userRow.portfolioProfile.status,
          error: userRow.portfolioProfile.error,
          parsedJson: userRow.portfolioProfile.parsedJson,
        }
      : null,
  };
}
