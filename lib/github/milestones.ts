import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { getAllConfig } from '@/lib/config';
import { generateStructuredJson } from '@/lib/ai/client';
import { buildMilestoneDetectionPrompt } from '@/lib/ai/prompts';
import { milestoneDetectionSchema } from '@/lib/ai/schemas';
import { extractManifestTokens } from '@/lib/skills/manifests';
import { emitPlatformNotification } from '@/lib/notifications/emit';
import { getGithubOctokitForUser } from './client';

export interface DeterministicHintMatch {
  matched: boolean;
  confidence: number;
  evidencePaths: string[];
  ambiguous: boolean;
}

export type HintClauseKind = 'dependency' | 'dep' | 'path' | 'file' | 'content';

export interface ParsedHintClause {
  kind: HintClauseKind;
  value: string;
}

export type FileContentsInput = Map<string, string> | Record<string, string>;

const CLAUSE_PREFIX_RE = /(?:^|\s+(?:OR\s+)?)(dependency|dep|path|file|content):/gi;
const SKIP_CONTENT_EXT_RE =
  /\.(png|jpe?g|gif|webp|ico|svg|pdf|zip|gz|tar|woff2?|ttf|eot|mp4|mp3|lock|map)$/i;
const SKIP_CONTENT_DIR_RE = /(^|\/)(node_modules|\.git|dist|build|\.next|coverage)\//i;

/**
 * Parses free-text MilestoneTemplate.detectionHint strings composed of
 * `dependency:x`, `path:glob`, `file:name`, `dep:x`, and `content:text` clauses
 * joined by spaces or `OR`. Preserves spaces inside clause arguments (e.g. `content:FOR UPDATE`).
 */
export function parseDetectionHintClauses(detectionHint: string): {
  clauses: ParsedHintClause[];
  hasUnrecognized: boolean;
} {
  const trimmed = detectionHint.trim();
  if (!trimmed) return { clauses: [], hasUnrecognized: false };

  const matches = Array.from(trimmed.matchAll(CLAUSE_PREFIX_RE));
  if (matches.length === 0) {
    return { clauses: [], hasUnrecognized: true };
  }

  const firstIndex = matches[0].index ?? 0;
  const hasLeadingUnknown = trimmed.slice(0, firstIndex).trim().length > 0;
  const clauses: ParsedHintClause[] = [];

  for (let i = 0; i < matches.length; i += 1) {
    const m = matches[i];
    const mStart = m.index ?? 0;
    const valStart = mStart + m[0].length;
    const valEnd = i + 1 < matches.length ? (matches[i + 1].index ?? trimmed.length) : trimmed.length;
    const rawVal = trimmed.slice(valStart, valEnd).replace(/\s+OR\s*$/i, '').trim();
    if (!rawVal) continue;
    clauses.push({
      kind: m[1].toLowerCase() as HintClauseKind,
      value: rawVal,
    });
  }

  return {
    clauses,
    hasUnrecognized: hasLeadingUnknown || clauses.length === 0,
  };
}

function normalizeRepoPath(p: string): string {
  return p.trim().toLowerCase().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
}

function globToRegExp(rawGlob: string): RegExp {
  const glob = normalizeRepoPath(rawGlob);
  let regex = '^';
  let i = 0;
  while (i < glob.length) {
    if (glob.slice(i, i + 3) === '**/') {
      regex += '(?:.*/)?';
      i += 3;
    } else if (glob.slice(i, i + 2) === '**') {
      regex += '.*';
      i += 2;
    } else if (glob[i] === '*') {
      regex += '[^/]*';
      i += 1;
    } else if (glob[i] === '?') {
      regex += '[^/]';
      i += 1;
    } else {
      regex += glob[i].replace(/[.+^${}()|[\]\\]/g, '\\$&');
      i += 1;
    }
  }
  regex += '$';
  return new RegExp(regex);
}

function matchPathPattern(filePaths: string[], rawPattern: string): string[] {
  const targets = rawPattern
    .split('|')
    .map((s) => normalizeRepoPath(s))
    .filter(Boolean);

  const hits: string[] = [];
  for (const target of targets) {
    const hasGlobChars = target.includes('*') || target.includes('?');
    if (hasGlobChars) {
      const re = globToRegExp(target);
      for (const p of filePaths) {
        if (re.test(normalizeRepoPath(p)) && !hits.includes(p)) {
          hits.push(p);
        }
      }
      continue;
    }

    const hasSlashOrDot = target.includes('/') || target.includes('.');
    for (const p of filePaths) {
      const norm = normalizeRepoPath(p);
      const matched = hasSlashOrDot
        ? norm === target || norm.endsWith(`/${target}`)
        : norm === target || norm.split('/').includes(target);
      if (matched && !hits.includes(p)) {
        hits.push(p);
      }
    }
  }
  return hits;
}

function toContentEntries(fileContents?: FileContentsInput): Array<[string, string]> {
  if (!fileContents) return [];
  if (fileContents instanceof Map) return Array.from(fileContents.entries());
  return Object.entries(fileContents);
}

function evaluateClause(
  clause: ParsedHintClause,
  filePaths: string[],
  manifestDeps: Set<string>,
  contentEntries: Array<[string, string]>,
): { matched: boolean; confidence: number; evidencePaths: string[] } {
  if (clause.kind === 'dependency' || clause.kind === 'dep') {
    const targets = clause.value
      .split(/[,|]/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const matchedDeps = targets.filter((t) => manifestDeps.has(t));
    return {
      matched: matchedDeps.length > 0,
      confidence: matchedDeps.length > 0 ? 0.92 : 0,
      evidencePaths: matchedDeps.map((d) => `dependency:${d}`),
    };
  }

  if (clause.kind === 'file') {
    const targets = clause.value
      .split(/[,|]/)
      .map((s) => normalizeRepoPath(s))
      .filter(Boolean);
    const matchedPaths: string[] = [];
    for (const target of targets) {
      const hit = filePaths.find((p) => {
        const norm = normalizeRepoPath(p);
        return norm === target || norm.endsWith(`/${target}`);
      });
      if (hit) matchedPaths.push(hit);
    }
    const allRequired = clause.value.includes(',');
    const ok =
      targets.length > 0 &&
      (allRequired ? matchedPaths.length === targets.length : matchedPaths.length > 0);
    return {
      matched: ok,
      confidence: ok ? 0.95 : 0,
      evidencePaths: matchedPaths.slice(0, 5),
    };
  }

  if (clause.kind === 'path') {
    const matchedPaths = matchPathPattern(filePaths, clause.value);
    return {
      matched: matchedPaths.length > 0,
      confidence: matchedPaths.length > 0 ? 0.88 : 0,
      evidencePaths: matchedPaths.slice(0, 5),
    };
  }

  // content:<text>
  const needle = clause.value.replace(/\\\$/g, '$').trim().toLowerCase();
  if (!needle || contentEntries.length === 0) {
    return { matched: false, confidence: 0, evidencePaths: [] };
  }
  const matchedFiles: string[] = [];
  for (const [filePath, body] of contentEntries) {
    if (body.toLowerCase().includes(needle)) {
      matchedFiles.push(filePath);
      if (matchedFiles.length >= 5) break;
    }
  }
  return {
    matched: matchedFiles.length > 0,
    confidence: matchedFiles.length > 0 ? 0.85 : 0,
    evidencePaths: matchedFiles,
  };
}

/**
 * Pure deterministic matcher for MilestoneTemplate.detectionHint formats:
 *   - "dependency:<pkg>", "path:<glob>", "content:<text>" joined by spaces or OR
 *   - legacy "file:<names>", "path:<dir|dir>", "dep:<pkg>"
 */
export function evaluateDetectionHint(
  detectionHint: string | null | undefined,
  filePaths: string[],
  manifestDeps: Set<string>,
  fileContents?: FileContentsInput,
): DeterministicHintMatch {
  if (!detectionHint || !detectionHint.trim()) {
    return { matched: false, confidence: 0, evidencePaths: [], ambiguous: false };
  }

  const { clauses, hasUnrecognized } = parseDetectionHintClauses(detectionHint);
  if (clauses.length === 0) {
    return { matched: false, confidence: 0, evidencePaths: [], ambiguous: true };
  }

  const contentEntries = toContentEntries(fileContents);
  let bestConfidence = 0;
  const collectedEvidence: string[] = [];

  for (const clause of clauses) {
    const res = evaluateClause(clause, filePaths, manifestDeps, contentEntries);
    if (res.matched) {
      if (res.confidence > bestConfidence) bestConfidence = res.confidence;
      for (const ep of res.evidencePaths) {
        if (!collectedEvidence.includes(ep) && collectedEvidence.length < 5) {
          collectedEvidence.push(ep);
        }
      }
    }
  }

  if (collectedEvidence.length > 0) {
    return {
      matched: true,
      confidence: bestConfidence,
      evidencePaths: collectedEvidence,
      ambiguous: false,
    };
  }

  const hasUnevaluatedContent =
    contentEntries.length === 0 && clauses.some((c) => c.kind === 'content');

  return {
    matched: false,
    confidence: 0,
    evidencePaths: [],
    ambiguous: hasUnrecognized || hasUnevaluatedContent,
  };
}

/**
 * Fetches repo file tree once (cached per commit sha for this push), evaluates
 * MilestoneTemplate.detectionHint against paths & small manifests, runs at most
 * ONE batched AI call for ambiguous hints, and stores evidence + suggested=true
 * (never auto-completing without student confirmation and stored evidence).
 */
export async function detectAndSuggestMilestonesForPush(params: {
  userId: string;
  userProjectId: string;
  repoFullName: string;
  commitSha: string;
}): Promise<{ suggestedCount: number }> {
  const { userId, userProjectId, repoFullName, commitSha } = params;
  const conn = await getGithubOctokitForUser(userId);
  if (!conn) return { suggestedCount: 0 };

  const [owner, repo] = repoFullName.split('/');
  if (!owner || !repo) return { suggestedCount: 0 };

  const [config, milestones] = await Promise.all([
    getAllConfig(),
    prisma.userMilestone.findMany({
      where: {
        userProjectId,
        userProject: { userId },
        status: { not: 'COMPLETED' },
      },
      include: {
        milestoneTemplate: {
          select: { id: true, title: true, detectionHint: true },
        },
      },
    }),
  ]);

  if (milestones.length === 0) return { suggestedCount: 0 };

  let filePaths: string[] = [];
  try {
    const treeRes = await conn.octokit.git.getTree({
      owner,
      repo,
      tree_sha: commitSha,
      recursive: '1',
    });
    filePaths = treeRes.data.tree
      .filter((node) => node.type === 'blob' && typeof node.path === 'string')
      .map((node) => node.path as string)
      .slice(0, config.githubLimits.maxFilesScanned);
  } catch {
    return { suggestedCount: 0 };
  }

  // Extract dependency tokens from small manifest files present in tree
  const manifestDeps = new Set<string>();
  const pathSet = new Set(filePaths);
  for (const manifestFile of config.githubLimits.manifestFiles) {
    if (!pathSet.has(manifestFile)) continue;
    try {
      const contentRes = await conn.octokit.repos.getContent({
        owner,
        repo,
        path: manifestFile,
        ref: commitSha,
      });
      if (!Array.isArray(contentRes.data) && contentRes.data.type === 'file' && 'content' in contentRes.data) {
        const buf = Buffer.from(contentRes.data.content, 'base64');
        if (buf.byteLength <= config.githubLimits.maxManifestBytes) {
          for (const dep of extractManifestTokens(manifestFile, buf.toString('utf8'))) {
            manifestDeps.add(dep.toLowerCase());
          }
        }
      }
    } catch {
      // Ignore individual manifest fetch errors
    }
  }

  const updates: Array<{
    userMilestoneId: string;
    confidence: number;
    evidencePaths: string[];
    reason: string;
  }> = [];
  const pendingContentMilestones: typeof milestones = [];
  const ambiguousMilestones: Array<{
    userMilestoneId: string;
    title: string;
    detectionHint: string;
  }> = [];

  for (const um of milestones) {
    const hint = um.milestoneTemplate.detectionHint;
    const match = evaluateDetectionHint(hint, filePaths, manifestDeps);
    if (match.matched && match.evidencePaths.length > 0) {
      updates.push({
        userMilestoneId: um.id,
        confidence: match.confidence,
        evidencePaths: match.evidencePaths,
        reason: `Matched detection hint (${hint}) at commit ${commitSha.slice(0, 7)}`,
      });
    } else if (hint && parseDetectionHintClauses(hint).clauses.some((c) => c.kind === 'content')) {
      pendingContentMilestones.push(um);
    } else if (match.ambiguous && hint) {
      ambiguousMilestones.push({
        userMilestoneId: um.id,
        title: um.milestoneTemplate.title,
        detectionHint: hint,
      });
    }
  }

  // Lazily fetch small source files only when content:<text> hints need checking
  if (pendingContentMilestones.length > 0) {
    const fileContents = new Map<string, string>();
    const candidateFiles = filePaths
      .filter((p) => !SKIP_CONTENT_DIR_RE.test(p) && !SKIP_CONTENT_EXT_RE.test(p))
      .slice(0, Math.min(config.githubLimits.maxFilesScanned, 20));

    const batchSize = Math.max(1, config.githubLimits.maxConcurrency);
    for (let i = 0; i < candidateFiles.length; i += batchSize) {
      const batch = candidateFiles.slice(i, i + batchSize);
      await Promise.all(
        batch.map(async (filePath) => {
          try {
            const res = await conn.octokit.repos.getContent({
              owner,
              repo,
              path: filePath,
              ref: commitSha,
            });
            if (!Array.isArray(res.data) && res.data.type === 'file' && 'content' in res.data) {
              const buf = Buffer.from(res.data.content, 'base64');
              if (buf.byteLength <= config.githubLimits.maxManifestBytes) {
                fileContents.set(filePath, buf.toString('utf8'));
              }
            }
          } catch {
            // Ignore individual file fetch errors
          }
        }),
      );
    }

    for (const um of pendingContentMilestones) {
      const hint = um.milestoneTemplate.detectionHint;
      const match = evaluateDetectionHint(hint, filePaths, manifestDeps, fileContents);
      if (match.matched && match.evidencePaths.length > 0) {
        updates.push({
          userMilestoneId: um.id,
          confidence: match.confidence,
          evidencePaths: match.evidencePaths,
          reason: `Matched detection hint (${hint}) at commit ${commitSha.slice(0, 7)}`,
        });
      } else if (match.ambiguous && hint) {
        ambiguousMilestones.push({
          userMilestoneId: um.id,
          title: um.milestoneTemplate.title,
          detectionHint: hint,
        });
      }
    }
  }

  // At most ONE batched AI call per push for ambiguous hints
  if (ambiguousMilestones.length > 0) {
    const aiRes = await generateStructuredJson({
      prompt: buildMilestoneDetectionPrompt({
        repoFullName,
        filePaths,
        milestones: ambiguousMilestones,
      }),
      schema: milestoneDetectionSchema,
      timeoutMs: config.aiLimits.jsonTimeoutMs,
      fallback: () => ({ suggestions: [] }),
    });

    const allowedIds = new Set(ambiguousMilestones.map((m) => m.userMilestoneId));
    for (const s of aiRes.data.suggestions) {
      if (!allowedIds.has(s.userMilestoneId)) continue;
      if (!s.matched || s.evidencePaths.length === 0) continue; // never without evidence
      updates.push({
        userMilestoneId: s.userMilestoneId,
        confidence: s.confidence,
        evidencePaths: s.evidencePaths,
        reason: s.reason || `AI milestone match at commit ${commitSha.slice(0, 7)}`,
      });
    }
  }

  if (updates.length === 0) return { suggestedCount: 0 };

  await prisma.$transaction(async (tx) => {
    for (const u of updates) {
      await tx.userMilestone.update({
        where: { id: u.userMilestoneId },
        data: {
          source: 'GITHUB',
          confidence: u.confidence,
          suggested: true,
          evidence: {
            source: 'GITHUB',
            repoFullName,
            commitSha,
            paths: u.evidencePaths,
            reason: u.reason,
          } as unknown as Prisma.InputJsonValue,
        },
      });
    }
  });

  await Promise.all(
    updates.map((u) =>
      emitPlatformNotification({
        userId,
        title: 'GitHub suggested a milestone',
        message: `GitHub push evidence matched a milestone (${u.evidencePaths[0]}).`,
        type: 'milestone_suggested',
        dedupeKey: `milestone-suggested:${u.userMilestoneId}`,
        link: `/dashboard/projects/${userProjectId}`,
      }).catch(() => {}),
    ),
  );

  return { suggestedCount: updates.length };
}
