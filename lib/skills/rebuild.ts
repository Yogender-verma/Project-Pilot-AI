import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { getAllConfig } from '@/lib/config';
import { getSkillAliasCatalog } from './catalog';
import {
  extractFromGithub,
  extractFromLinkedin,
  extractFromPortfolio,
  extractFromPortfolioProjects,
  extractFromResume,
  extractFromResumeProjects,
  extractManualSkills,
  type GithubRepoSignalInput,
  type ResumeProjectInput,
} from './extractors';
import { mergeSkills, type ExtractedSkill, type SkillEvidenceItem } from './merge';

export interface StoredSkillEvidenceMeta {
  dismissed?: boolean;
  needsConfirmation?: boolean;
  items: SkillEvidenceItem[];
}

export function parseStoredEvidence(raw: unknown): StoredSkillEvidenceMeta {
  if (Array.isArray(raw)) {
    let dismissed = false;
    let needsConfirmation = false;
    const items: SkillEvidenceItem[] = [];
    for (const entry of raw) {
      if (!entry || typeof entry !== 'object') continue;
      const obj = entry as Record<string, unknown>;
      if (obj.dismissed === true) dismissed = true;
      if (obj.needsConfirmation === true) needsConfirmation = true;
      if (typeof obj.source === 'string' && typeof obj.detail === 'string') {
        items.push({
          source: obj.source as SkillEvidenceItem['source'],
          detail: obj.detail,
        });
      }
    }
    return { dismissed, needsConfirmation, items };
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    return {
      dismissed: obj.dismissed === true,
      needsConfirmation: obj.needsConfirmation === true,
      items: Array.isArray(obj.items) ? (obj.items as SkillEvidenceItem[]) : [],
    };
  }
  return { dismissed: false, needsConfirmation: false, items: [] };
}

export function serializeSkillEvidence(
  items: SkillEvidenceItem[],
  flags: { dismissed?: boolean; needsConfirmation?: boolean } = {},
): Prisma.InputJsonValue {
  const payload: Array<Record<string, unknown>> = items.map((i) => ({
    source: i.source,
    detail: i.detail,
  }));
  if (flags.dismissed) {
    payload.push({ dismissed: true });
  }
  if (flags.needsConfirmation) {
    payload.push({ needsConfirmation: true });
  }
  return payload as unknown as Prisma.InputJsonValue;
}

export function formatEvidenceSummary(items: SkillEvidenceItem[]): string {
  if (items.length === 0) return '';
  const labels = Array.from(
    new Set(
      items.map((item) => {
        if (item.source === 'GITHUB') return item.detail;
        if (item.source === 'RESUME') return 'resume';
        if (item.source === 'PORTFOLIO') return 'portfolio';
        if (item.source === 'LINKEDIN') return 'LinkedIn';
        if (item.source === 'LEARNED') return 'learned project';
        return 'manual';
      }),
    ),
  );
  return `found in: ${labels.join(', ')}`;
}

export interface RebuildUserSkillsOptions {
  useAi?: boolean;
  extraResumeText?: string;
  extraGithubRepos?: GithubRepoSignalInput[];
}

export interface RebuildUserSkillsDiff {
  added: string[];
  updated: string[];
  needsConfirmation: string[];
}

/**
 * Rebuilds a user's skill graph across whichever sources are available
 * (manual, resume, resume projects, GitHub cache/repos, LinkedIn text).
 * Idempotent, single-$transaction persistence, preserves manually dismissed skills.
 */
export async function rebuildUserSkills(
  userId: string,
  options: RebuildUserSkillsOptions = {},
): Promise<RebuildUserSkillsDiff> {
  const [config, catalog, userRecord] = await Promise.all([
    getAllConfig(),
    getSkillAliasCatalog(),
    prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        skills: true,
        linkedinText: true,
        resumeProfile: {
          select: { parsedJson: true },
        },
        portfolioProfile: {
          select: { parsedJson: true },
        },
        githubRepoCache: {
          select: {
            repoFullName: true,
            languages: true,
            topics: true,
            fetchedAt: true,
          },
        },
        userSkills: {
          select: {
            skillId: true,
            source: true,
            confidence: true,
            evidence: true,
          },
        },
      },
    }),
  ]);

  if (!userRecord) {
    throw new Error('User not found for skill rebuild.');
  }

  // Track dismissed skills & existing manual/learned entries
  const dismissedSkillIds = new Set<string>();
  const existingBySkillId = new Map<
    string,
    { source: string; confidence: number; meta: StoredSkillEvidenceMeta }
  >();
  const existingManualSkillNames: string[] = [];

  for (const us of userRecord.userSkills) {
    const meta = parseStoredEvidence(us.evidence);
    existingBySkillId.set(us.skillId, {
      source: us.source,
      confidence: us.confidence,
      meta,
    });
    if (us.source === 'MANUAL' && meta.dismissed) {
      dismissedSkillIds.add(us.skillId);
    } else if (us.source === 'MANUAL') {
      const catEntry = catalog.skillsById.get(us.skillId);
      if (catEntry) existingManualSkillNames.push(catEntry.slug);
    }
  }

  const extractorLists: ExtractedSkill[][] = [];

  // 1. Manual skills (User.skills + non-dismissed MANUAL UserSkill rows)
  const manualList = [...(userRecord.skills || []), ...existingManualSkillNames];
  if (manualList.length > 0) {
    extractorLists.push(extractManualSkills({ skills: manualList, catalog }));
  }

  // 2. Resume text + parsed resume profile (skills & projects)
  const parsedResume = (userRecord.resumeProfile?.parsedJson ?? null) as Record<
    string,
    unknown
  > | null;
  const resumeTextParts: string[] = [];
  if (options.extraResumeText) resumeTextParts.push(options.extraResumeText);
  if (parsedResume) {
    if (typeof parsedResume.rawText === 'string') resumeTextParts.push(parsedResume.rawText);
    if (Array.isArray(parsedResume.skills)) {
      resumeTextParts.push(parsedResume.skills.filter((s) => typeof s === 'string').join(', '));
    }
    if (Array.isArray(parsedResume.experience)) {
      resumeTextParts.push(JSON.stringify(parsedResume.experience));
    }
  }
  const combinedResumeText = resumeTextParts.join('\n').trim();
  if (combinedResumeText) {
    extractorLists.push(
      await extractFromResume({
        text: combinedResumeText,
        catalog,
        contextMatchBoost: config.extractionThresholds.contextMatchBoost,
        aiConfig: {
          jsonTimeoutMs: config.aiLimits.jsonTimeoutMs,
          maxResumeChars: config.aiLimits.maxResumeChars,
        },
        useAi: options.useAi ?? true,
      }),
    );
  }

  if (parsedResume && Array.isArray(parsedResume.projects) && parsedResume.projects.length > 0) {
    const resumeProjects: ResumeProjectInput[] = parsedResume.projects
      .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
      .map((p) => ({
        name: typeof p.name === 'string' ? p.name : 'Project',
        description: typeof p.description === 'string' ? p.description : '',
        tech: Array.isArray(p.tech)
          ? p.tech.filter((t): t is string => typeof t === 'string')
          : [],
      }));
    if (resumeProjects.length > 0) {
      extractorLists.push(
        await extractFromResumeProjects({
          projects: resumeProjects,
          catalog,
        }),
      );
    }
  }

  // 3. GitHub cached repos + any extra repo signals passed in
  const cachedRepos: GithubRepoSignalInput[] = userRecord.githubRepoCache.map((r) => ({
    fullName: r.repoFullName,
    languages: (r.languages && typeof r.languages === 'object'
      ? r.languages
      : {}) as Record<string, number>,
    topics: r.topics || [],
    pushedAt: r.fetchedAt,
  }));
  const allRepos = [...cachedRepos, ...(options.extraGithubRepos || [])];
  if (allRepos.length > 0) {
    extractorLists.push(
      extractFromGithub({
        repos: allRepos,
        catalog,
        config: {
          recencyHalfLifeDays: config.githubLimits.recencyHalfLifeDays,
          minRepoSizeKb: config.githubLimits.minRepoSizeKb,
        },
      }),
    );
  }

  // 4. LinkedIn pasted profile text
  if (userRecord.linkedinText?.trim()) {
    extractorLists.push(
      extractFromLinkedin({
        text: userRecord.linkedinText,
        catalog,
        contextMatchBoost: config.extractionThresholds.contextMatchBoost,
      }),
    );
  }

  // 5. Optional uploaded or pasted Portfolio profile (projects, tech, skills, links)
  const parsedPortfolio = (userRecord.portfolioProfile?.parsedJson ?? null) as Record<
    string,
    unknown
  > | null;
  if (parsedPortfolio) {
    const portfolioTextParts: string[] = [];
    if (typeof parsedPortfolio.rawText === 'string') {
      portfolioTextParts.push(parsedPortfolio.rawText);
    }
    if (Array.isArray(parsedPortfolio.skills)) {
      portfolioTextParts.push(
        parsedPortfolio.skills.filter((s) => typeof s === 'string').join(', '),
      );
    }
    const combinedPortfolioText = portfolioTextParts.join('\n').trim();
    if (combinedPortfolioText) {
      extractorLists.push(
        await extractFromPortfolio({
          text: combinedPortfolioText,
          catalog,
          contextMatchBoost: config.extractionThresholds.contextMatchBoost,
          aiConfig: {
            jsonTimeoutMs: config.aiLimits.jsonTimeoutMs,
            maxResumeChars: config.aiLimits.maxResumeChars,
          },
          useAi: options.useAi ?? true,
        }),
      );
    }

    if (Array.isArray(parsedPortfolio.projects) && parsedPortfolio.projects.length > 0) {
      const portfolioProjects: ResumeProjectInput[] = parsedPortfolio.projects
        .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
        .map((p) => ({
          name: typeof p.name === 'string' ? p.name : 'Project',
          description: typeof p.description === 'string' ? p.description : '',
          tech: Array.isArray(p.tech)
            ? p.tech.filter((t): t is string => typeof t === 'string')
            : [],
        }));
      if (portfolioProjects.length > 0) {
        extractorLists.push(
          await extractFromPortfolioProjects({
            projects: portfolioProjects,
            catalog,
          }),
        );
      }
    }
  }

  const merged = mergeSkills(
    extractorLists,
    config.sourceWeights,
    config.extractionThresholds,
  ).filter((item) => !dismissedSkillIds.has(item.skillId));

  const added: string[] = [];
  const updated: string[] = [];
  const needsConfirmation: string[] = [];

  const toPersist = merged.map((item) => {
    const existing = existingBySkillId.get(item.skillId);
    const skillSlug = catalog.skillsById.get(item.skillId)?.slug || item.skillId;
    if (item.needsConfirmation) {
      needsConfirmation.push(skillSlug);
    }

    if (!existing) {
      added.push(skillSlug);
    } else if (
      existing.source !== item.source ||
      Math.abs(existing.confidence - item.confidence) > 0.001 ||
      JSON.stringify(existing.meta.items) !== JSON.stringify(item.evidence)
    ) {
      updated.push(skillSlug);
    }

    return item;
  });

  const mergedIds = new Set(toPersist.map((m) => m.skillId));
  const staleAutoSkillIds = Array.from(existingBySkillId.entries())
    .filter(([skillId, existing]) => {
      if (mergedIds.has(skillId)) return false;
      if (existing.source === 'MANUAL' || existing.source === 'LEARNED') return false;
      return true;
    })
    .map(([skillId]) => skillId);

  await prisma.$transaction(
    async (tx) => {
      if (staleAutoSkillIds.length > 0) {
        await tx.userSkill.deleteMany({
          where: {
            userId,
            skillId: { in: staleAutoSkillIds },
          },
        });
      }

      if (toPersist.length > 0) {
        await Promise.all(
          toPersist.map((item) =>
            tx.userSkill.upsert({
              where: {
                userId_skillId: {
                  userId,
                  skillId: item.skillId,
                },
              },
              update: {
                source: item.source,
                confidence: item.confidence,
                evidence: serializeSkillEvidence(item.evidence, {
                  needsConfirmation: item.needsConfirmation,
                }),
              },
              create: {
                userId,
                skillId: item.skillId,
                source: item.source,
                confidence: item.confidence,
                evidence: serializeSkillEvidence(item.evidence, {
                  needsConfirmation: item.needsConfirmation,
                }),
              },
            }),
          ),
        );
      }
    },
    { maxWait: 10_000, timeout: 20_000 },
  );

  return { added, updated, needsConfirmation };
}
