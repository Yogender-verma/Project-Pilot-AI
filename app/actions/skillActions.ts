'use server';

import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { getConfig } from '@/lib/config';
import { checkDbRateLimit } from '@/lib/rateLimit';
import { requireAuthenticatedDbUserId } from '@/lib/auth/serverUser';
import { invalidateUserSummaryCache } from '@/lib/cache/userSummaryCache';
import { groupActiveSkillCatalog, listActiveSkillCatalogRows } from '@/lib/skills/catalog';
import {
  parseStoredEvidence,
  rebuildUserSkills,
  serializeSkillEvidence,
} from '@/lib/skills/rebuild';

const skillIdSchema = z.object({
  skillId: z.string().min(1),
});

const listSkillsInputSchema = z
  .object({
    search: z.string().trim().max(100).optional(),
  })
  .optional();

async function getAuthenticatedDbUserId(): Promise<string> {
  return requireAuthenticatedDbUserId();
}

export async function triggerSkillRebuild() {
  const userId = await getAuthenticatedDbUserId();
  const rateLimits = await getConfig('rateLimits');
  const rate = await checkDbRateLimit({
    key: `skill-rebuild:${userId}`,
    limit: rateLimits.rebuildMax,
    windowMs: rateLimits.rebuildWindowMs,
  });
  if (!rate.allowed) {
    throw new Error('Skill rebuild rate limit exceeded. Please wait a few minutes.');
  }
  const rebuilt = await rebuildUserSkills(userId);
  invalidateUserSummaryCache(userId);
  return rebuilt;
}

export async function confirmUserSkill(input: unknown) {
  const parsed = skillIdSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: 'Invalid skillId' };
  }

  const userId = await getAuthenticatedDbUserId();
  const existing = await prisma.userSkill.findUnique({
    where: {
      userId_skillId: {
        userId,
        skillId: parsed.data.skillId,
      },
    },
    select: { evidence: true },
  });

  if (!existing) {
    return { success: false as const, error: 'Skill not found for user' };
  }

  const meta = parseStoredEvidence(existing.evidence);
  await prisma.userSkill.update({
    where: {
      userId_skillId: {
        userId,
        skillId: parsed.data.skillId,
      },
    },
    data: {
      source: 'MANUAL',
      confidence: 1,
      evidence: serializeSkillEvidence(
        [...meta.items, { source: 'MANUAL', detail: 'confirmed by user' }],
        { dismissed: false, needsConfirmation: false },
      ),
    },
  });

  invalidateUserSummaryCache(userId);
  return { success: true as const };
}

export async function dismissUserSkill(input: unknown) {
  const parsed = skillIdSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: 'Invalid skillId' };
  }

  const userId = await getAuthenticatedDbUserId();
  await prisma.userSkill.upsert({
    where: {
      userId_skillId: {
        userId,
        skillId: parsed.data.skillId,
      },
    },
    update: {
      source: 'MANUAL',
      confidence: 0,
      evidence: serializeSkillEvidence(
        [{ source: 'MANUAL', detail: 'dismissed by user' }],
        { dismissed: true, needsConfirmation: false },
      ),
    },
    create: {
      userId,
      skillId: parsed.data.skillId,
      source: 'MANUAL',
      confidence: 0,
      evidence: serializeSkillEvidence(
        [{ source: 'MANUAL', detail: 'dismissed by user' }],
        { dismissed: true, needsConfirmation: false },
      ),
    },
  });

  invalidateUserSummaryCache(userId);
  return { success: true as const };
}

export async function addManualUserSkill(input: unknown) {
  const parsed = skillIdSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: 'Invalid skillId' };
  }

  const userId = await getAuthenticatedDbUserId();
  const skill = await prisma.skill.findUnique({
    where: { id: parsed.data.skillId },
    select: { id: true, isActive: true },
  });
  if (!skill || !skill.isActive) {
    return { success: false as const, error: 'Skill not found' };
  }

  await prisma.userSkill.upsert({
    where: {
      userId_skillId: {
        userId,
        skillId: skill.id,
      },
    },
    update: {
      source: 'MANUAL',
      confidence: 1,
      evidence: serializeSkillEvidence(
        [{ source: 'MANUAL', detail: 'added manually' }],
        { dismissed: false, needsConfirmation: false },
      ),
    },
    create: {
      userId,
      skillId: skill.id,
      source: 'MANUAL',
      confidence: 1,
      evidence: serializeSkillEvidence(
        [{ source: 'MANUAL', detail: 'added manually' }],
        { dismissed: false, needsConfirmation: false },
      ),
    },
  });

  invalidateUserSummaryCache(userId);
  return { success: true as const };
}

/**
 * Lists active catalog skills (searchable, grouped by category) for skill pickers.
 */
export async function listActiveSkillsAction(input?: unknown) {
  await getAuthenticatedDbUserId();

  const parsed = listSkillsInputSchema.safeParse(input);
  const query = parsed.success && parsed.data?.search ? parsed.data.search : undefined;
  const allSkills = await listActiveSkillCatalogRows();
  return groupActiveSkillCatalog(allSkills, query);
}
