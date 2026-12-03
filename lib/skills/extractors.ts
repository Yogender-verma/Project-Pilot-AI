import 'server-only';
import { generateStructuredJson } from '@/lib/ai/client';
import {
  buildExtractResumeProjectsPrompt,
  buildImpliedSkillsPrompt,
} from '@/lib/ai/prompts';
import {
  impliedSkillSlugsSchema,
  resumeExtractedProjectsSchema,
} from '@/lib/ai/schemas';
import { matchSkills, type SkillAliasCatalog } from './match';
import { extractManifestTokens } from './manifests';
import type { ExtractedSkill } from './merge';
import { normalizeAlias } from './normalize';

export interface ResumeProjectInput {
  name: string;
  description?: string;
  tech?: string[];
}

export interface GithubRepoSignalInput {
  fullName: string;
  languages: Record<string, number>;
  topics: string[];
  manifests?: Array<{ filename: string; content: string }>;
  pushedAt?: Date | string | null;
  sizeKb?: number;
  isFork?: boolean;
  hasUserCommits?: boolean;
}

export interface GithubExtractorConfig {
  recencyHalfLifeDays: number;
  minRepoSizeKb: number;
}

export interface ExtractorAiConfig {
  jsonTimeoutMs: number;
  maxResumeChars: number;
}

function resolveCatalogSlugsList(catalog: SkillAliasCatalog): Array<{ slug: string; name: string }> {
  return Array.from(catalog.skillsById.values()).map((s) => ({
    slug: s.slug,
    name: s.name,
  }));
}

/**
 * Extracts deterministic skills from resume text via O(n) n-gram matching,
 * plus an optional AI pass for implied skills strictly filtered to known DB slugs.
 */
export async function extractFromResume(params: {
  text: string;
  catalog: SkillAliasCatalog;
  contextMatchBoost: number;
  aiConfig?: ExtractorAiConfig;
  useAi?: boolean;
  source?: 'RESUME' | 'PORTFOLIO';
}): Promise<ExtractedSkill[]> {
  const { text, catalog, contextMatchBoost, aiConfig, useAi = true, source = 'RESUME' } = params;
  const trimmed = text.trim();
  if (!trimmed) return [];

  const boundedText = aiConfig ? trimmed.slice(0, aiConfig.maxResumeChars) : trimmed;
  const matched = matchSkills(boundedText, catalog);
  const extracted: ExtractedSkill[] = [];
  const sourceLabel = source === 'PORTFOLIO' ? 'portfolio' : 'resume';

  for (const [skillId, hit] of matched.entries()) {
    const base = Math.min(1, 0.72 + Math.min(hit.count - 1, 3) * 0.08 + (hit.contextMatched ? contextMatchBoost : 0));
    extracted.push({
      skillId,
      source,
      confidence: Math.min(1, base),
      evidence: [
        {
          source,
          detail: hit.snippets[0]
            ? `matched in ${sourceLabel} (${hit.count}x: "${hit.snippets[0]}")`
            : `matched in ${sourceLabel} (${hit.count}x)`,
        },
      ],
    });
  }

  if (useAi && aiConfig && catalog.skillsBySlug.size > 0) {
    const allowedSkills = resolveCatalogSlugsList(catalog);
    const aiResult = await generateStructuredJson({
      prompt: buildImpliedSkillsPrompt(boundedText, allowedSkills),
      schema: impliedSkillSlugsSchema,
      timeoutMs: aiConfig.jsonTimeoutMs,
      fallback: () => ({ skillSlugs: [] }),
    });

    for (const rawSlug of aiResult.data.skillSlugs) {
      const normalized = rawSlug.trim().toLowerCase();
      const catalogEntry =
        catalog.skillsBySlug.get(normalized) ??
        (() => {
          const ids = catalog.aliasMap.get(normalizeAlias(rawSlug));
          return ids?.[0] ? catalog.skillsById.get(ids[0]) : undefined;
        })();

      if (!catalogEntry) continue; // drop unknown names, never insert
      if (matched.has(catalogEntry.id)) continue; // already matched directly

      extracted.push({
        skillId: catalogEntry.id,
        source,
        confidence: 0.7,
        evidence: [
          {
            source,
            detail: `implied by ${sourceLabel} work (${catalogEntry.name})`,
          },
        ],
      });
    }
  }

  return extracted;
}

/**
 * Extracts skills from resume or portfolio project sections (structured projects array or
 * raw project section text parsed via AI first, then deterministic matchSkills).
 */
export async function extractFromResumeProjects(params: {
  projects?: ResumeProjectInput[];
  rawProjectsText?: string;
  catalog: SkillAliasCatalog;
  aiConfig?: ExtractorAiConfig;
  source?: 'RESUME' | 'PORTFOLIO';
}): Promise<ExtractedSkill[]> {
  const { projects = [], rawProjectsText, catalog, aiConfig, source = 'RESUME' } = params;
  let resolvedProjects: ResumeProjectInput[] = [...projects];
  const sourceLabel = source === 'PORTFOLIO' ? 'portfolio' : 'resume';

  if (resolvedProjects.length === 0 && rawProjectsText?.trim() && aiConfig) {
    const aiResult = await generateStructuredJson({
      prompt: buildExtractResumeProjectsPrompt(rawProjectsText.trim().slice(0, aiConfig.maxResumeChars)),
      schema: resumeExtractedProjectsSchema,
      timeoutMs: aiConfig.jsonTimeoutMs,
      fallback: () => ({ projects: [] }),
    });
    resolvedProjects = aiResult.data.projects;
  }

  const extracted: ExtractedSkill[] = [];
  for (const proj of resolvedProjects) {
    const combined = [proj.name, proj.description || '', ...(proj.tech || [])].join(' ');
    const matched = matchSkills(combined, catalog);
    for (const [skillId, hit] of matched.entries()) {
      extracted.push({
        skillId,
        source,
        confidence: Math.min(1, 0.75 + Math.min(hit.count - 1, 2) * 0.1),
        evidence: [
          {
            source,
            detail: `${sourceLabel} project: ${proj.name}`,
          },
        ],
      });
    }
  }

  return extracted;
}

export async function extractFromPortfolio(params: {
  text: string;
  catalog: SkillAliasCatalog;
  contextMatchBoost: number;
  aiConfig?: ExtractorAiConfig;
  useAi?: boolean;
}): Promise<ExtractedSkill[]> {
  return extractFromResume({ ...params, source: 'PORTFOLIO' });
}

export async function extractFromPortfolioProjects(params: {
  projects?: ResumeProjectInput[];
  rawProjectsText?: string;
  catalog: SkillAliasCatalog;
  aiConfig?: ExtractorAiConfig;
}): Promise<ExtractedSkill[]> {
  return extractFromResumeProjects({ ...params, source: 'PORTFOLIO' });
}

/**
 * Extracts skills from GitHub repositories (language bytes, topics, dependency manifests).
 * Skips forks unless hasUserCommits is true; weights confidence by recency and size.
 */
export function extractFromGithub(params: {
  repos: GithubRepoSignalInput[];
  catalog: SkillAliasCatalog;
  config: GithubExtractorConfig;
  now?: Date;
}): ExtractedSkill[] {
  const { repos, catalog, config, now = new Date() } = params;
  const repoMatches = new Map<
    string,
    { maxConf: number; repoNames: Set<string>; matchReasons: Set<string> }
  >();

  for (const repo of repos) {
    if (repo.isFork && !repo.hasUserCommits) continue;
    if (typeof repo.sizeKb === 'number' && repo.sizeKb < config.minRepoSizeKb) continue;

    // Recency weight (half-life decay)
    let recencyFactor = 1;
    if (repo.pushedAt) {
      const pushedMs = new Date(repo.pushedAt).getTime();
      if (!Number.isNaN(pushedMs)) {
        const ageDays = Math.max(0, (now.getTime() - pushedMs) / 86_400_000);
        recencyFactor = Math.max(0.35, Math.exp((-Math.LN2 * ageDays) / config.recencyHalfLifeDays));
      }
    }

    const languageNames = Object.keys(repo.languages || {});
    const manifestTokens: string[] = [];
    for (const m of repo.manifests || []) {
      manifestTokens.push(...extractManifestTokens(m.filename, m.content));
    }

    const repoSignalText = [...languageNames, ...(repo.topics || []), ...manifestTokens].join(' ');
    const matched = matchSkills(repoSignalText, catalog);

    for (const [skillId] of matched.entries()) {
      let entry = repoMatches.get(skillId);
      if (!entry) {
        entry = { maxConf: 0, repoNames: new Set(), matchReasons: new Set() };
        repoMatches.set(skillId, entry);
      }
      const conf = Math.min(1, 0.85 * recencyFactor);
      if (conf > entry.maxConf) entry.maxConf = conf;
      entry.repoNames.add(repo.fullName);
      if (manifestTokens.length > 0) entry.matchReasons.add('manifest');
      if (languageNames.length > 0) entry.matchReasons.add('languages');
    }
  }

  const extracted: ExtractedSkill[] = [];
  for (const [skillId, info] of repoMatches.entries()) {
    const repoCount = info.repoNames.size;
    const sample = Array.from(info.repoNames).slice(0, 3).join(', ');
    extracted.push({
      skillId,
      source: 'GITHUB',
      confidence: Math.min(1, info.maxConf + Math.min(repoCount - 1, 3) * 0.05),
      evidence: [
        {
          source: 'GITHUB',
          detail: `GitHub (${repoCount} repo${repoCount === 1 ? '' : 's'}: ${sample})`,
        },
      ],
    });
  }

  return extracted;
}

/**
 * Extracts skills from pasted LinkedIn profile text or uploaded LinkedIn PDF text.
 */
export function extractFromLinkedin(params: {
  text: string;
  catalog: SkillAliasCatalog;
  contextMatchBoost: number;
}): ExtractedSkill[] {
  const { text, catalog, contextMatchBoost } = params;
  const trimmed = text.trim();
  if (!trimmed) return [];

  const matched = matchSkills(trimmed, catalog);
  const extracted: ExtractedSkill[] = [];
  for (const [skillId, hit] of matched.entries()) {
    extracted.push({
      skillId,
      source: 'LINKEDIN',
      confidence: Math.min(
        1,
        0.7 + Math.min(hit.count - 1, 3) * 0.08 + (hit.contextMatched ? contextMatchBoost : 0),
      ),
      evidence: [
        {
          source: 'LINKEDIN',
          detail: hit.snippets[0]
            ? `LinkedIn profile (${hit.count}x: "${hit.snippets[0]}")`
            : `LinkedIn profile (${hit.count}x)`,
        },
      ],
    });
  }

  return extracted;
}

/**
 * Resolves manually entered skill names or slugs against the Skill catalog (confidence 1).
 */
export function extractManualSkills(params: {
  skills: string[];
  catalog: SkillAliasCatalog;
}): ExtractedSkill[] {
  const { skills, catalog } = params;
  const seenIds = new Set<string>();
  const extracted: ExtractedSkill[] = [];

  for (const raw of skills) {
    const normSlug = raw.trim().toLowerCase();
    const bySlug = catalog.skillsBySlug.get(normSlug);
    const byAliasIds = catalog.aliasMap.get(normalizeAlias(raw));
    const resolved =
      bySlug ?? (byAliasIds?.[0] ? catalog.skillsById.get(byAliasIds[0]) : undefined);

    if (!resolved || seenIds.has(resolved.id)) continue;
    seenIds.add(resolved.id);

    extracted.push({
      skillId: resolved.id,
      source: 'MANUAL',
      confidence: 1,
      evidence: [{ source: 'MANUAL', detail: 'added manually' }],
    });
  }

  return extracted;
}
