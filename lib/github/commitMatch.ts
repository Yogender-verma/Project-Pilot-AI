export interface CommitCandidate {
  sha: string;
  message: string;
  dateStr: string;
}

export interface MilestoneCommitTarget {
  id: string;
  orderIndex: number;
  status: 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED';
  commitMessage: string | null;
}

export interface MatchedCommitMilestone {
  milestoneId: string;
  orderIndex: number;
  commitSha: string;
  message: string;
  dateStr: string;
  matchKind: 'exact' | 'suffix';
}

export interface OutOfOrderMilestoneHint {
  earliestIncompleteOrder: number;
  earliestIncompleteTitle: string;
  completedHigherOrder: number;
}

/**
 * Extracts and normalizes the subject line of a git commit message for matching:
 * takes the first line, trims, strips trailing GitHub PR numbers like "(#42)",
 * collapses internal whitespace, and lowercases.
 */
export function normalizeCommitHeader(rawMessage: string | null | undefined): string {
  if (!rawMessage) return '';
  const firstLine = rawMessage.split(/\r?\n/)[0] ?? '';
  return firstLine
    .trim()
    .replace(/\s*\(#\d+\)\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Returns 2 for an exact normalized match, 1 for a prefix match with a bounded
 * separator-delimited suffix (<= maxExtraSuffixChars), or 0 otherwise.
 */
export function scoreCommitMessageMatch(
  commitHeaderRaw: string | null | undefined,
  milestoneCommitMessage: string | null | undefined,
  maxExtraSuffixChars: number,
): 0 | 1 | 2 {
  const commitNorm = normalizeCommitHeader(commitHeaderRaw);
  const targetNorm = normalizeCommitHeader(milestoneCommitMessage);
  if (!commitNorm || !targetNorm) return 0;

  if (commitNorm === targetNorm) return 2;

  if (commitNorm.startsWith(targetNorm)) {
    const rawSuffix = commitNorm.slice(targetNorm.length);
    if (!/^[\s\-:,/(\[]/.test(rawSuffix)) {
      return 0;
    }
    const trimmedSuffix = rawSuffix.trim();
    if (trimmedSuffix.length <= Math.max(0, maxExtraSuffixChars)) {
      return 1;
    }
  }

  return 0;
}

/**
 * Matches incoming commits against incomplete milestones in chronological order.
 * Guarantee:
 * - Already COMPLETED milestones are skipped and never overwritten.
 * - Each commit completes at most one milestone (prefers exact match over suffix match).
 * - Each milestone is claimed at most once.
 */
export function matchCommitsToMilestones(
  commits: CommitCandidate[],
  milestones: MilestoneCommitTarget[],
  maxExtraSuffixChars: number,
): MatchedCommitMilestone[] {
  if (commits.length === 0 || milestones.length === 0) return [];

  const incompleteOrdered = milestones
    .filter((m) => m.status !== 'COMPLETED' && Boolean(m.commitMessage?.trim()))
    .sort((a, b) => a.orderIndex - b.orderIndex);

  if (incompleteOrdered.length === 0) return [];

  // Process oldest commits first so earlier steps are timestamped in build order.
  const chronologicalCommits = commits
    .map((c, idx) => ({
      commit: c,
      idx,
      ts: Date.parse(c.dateStr),
    }))
    .sort((a, b) => {
      const aValid = Number.isFinite(a.ts);
      const bValid = Number.isFinite(b.ts);
      if (aValid && bValid && a.ts !== b.ts) return a.ts - b.ts;
      // Preserve reverse input order when GitHub returns newest-first and dates are invalid.
      return b.idx - a.idx;
    });

  // Pre-normalize milestone commit messages once and index exact strings in a Map
  // so O(C) exact lookups avoid O(C * M) repeated header normalization.
  const preparedMilestones = incompleteOrdered
    .map((m) => ({
      milestone: m,
      normTarget: normalizeCommitHeader(m.commitMessage),
    }))
    .filter((item) => item.normTarget.length > 0);

  if (preparedMilestones.length === 0) return [];

  const exactByNormTarget = new Map<string, MilestoneCommitTarget[]>();
  for (const item of preparedMilestones) {
    const bucket = exactByNormTarget.get(item.normTarget);
    if (bucket) {
      bucket.push(item.milestone);
    } else {
      exactByNormTarget.set(item.normTarget, [item.milestone]);
    }
  }

  const suffixCap = Math.max(0, maxExtraSuffixChars);
  const claimedMilestoneIds = new Set<string>();
  const matches: MatchedCommitMilestone[] = [];

  for (const { commit } of chronologicalCommits) {
    if (claimedMilestoneIds.size >= preparedMilestones.length) break;

    const rawFirstLine = (commit.message ?? '').split(/\r?\n/)[0]?.trim() ?? '';
    if (!rawFirstLine) continue;

    const commitNorm = normalizeCommitHeader(rawFirstLine);
    if (!commitNorm) continue;

    let bestMilestone: MilestoneCommitTarget | null = null;
    let bestScore: 0 | 1 | 2 = 0;

    // 1. O(1) exact normalized header lookup first
    const exactCandidates = exactByNormTarget.get(commitNorm);
    if (exactCandidates) {
      for (const candidate of exactCandidates) {
        if (!claimedMilestoneIds.has(candidate.id)) {
          bestMilestone = candidate;
          bestScore = 2;
          break;
        }
      }
    }

    // 2. Fallback to bounded prefix match only when no exact match succeeded
    if (!bestMilestone) {
      for (const { milestone, normTarget } of preparedMilestones) {
        if (claimedMilestoneIds.has(milestone.id)) continue;
        if (!commitNorm.startsWith(normTarget)) continue;
        const rawSuffix = commitNorm.slice(normTarget.length);
        if (!/^[\s\-:,/(\[]/.test(rawSuffix)) continue;
        if (rawSuffix.trim().length <= suffixCap) {
          bestMilestone = milestone;
          bestScore = 1;
          break;
        }
      }
    }

    if (bestMilestone && bestScore > 0) {
      claimedMilestoneIds.add(bestMilestone.id);
      matches.push({
        milestoneId: bestMilestone.id,
        orderIndex: bestMilestone.orderIndex,
        commitSha: commit.sha,
        message: rawFirstLine,
        dateStr: commit.dateStr,
        matchKind: bestScore === 2 ? 'exact' : 'suffix',
      });
    }
  }

  return matches;
}

/**
 * Returns a gentle non-blocking hint if a student completed a later step while
 * an earlier milestone step is still not completed.
 */
export function findOutOfOrderMilestoneHint(
  milestones: Array<{ orderIndex: number; title: string; status: string }>,
): OutOfOrderMilestoneHint | null {
  if (milestones.length === 0) return null;
  const sorted = [...milestones].sort((a, b) => a.orderIndex - b.orderIndex);
  const earliestIncomplete = sorted.find((m) => m.status !== 'COMPLETED');
  if (!earliestIncomplete) return null;

  let highestCompletedHigher = -1;
  for (const ms of sorted) {
    if (ms.status === 'COMPLETED' && ms.orderIndex > earliestIncomplete.orderIndex) {
      if (ms.orderIndex > highestCompletedHigher) {
        highestCompletedHigher = ms.orderIndex;
      }
    }
  }

  if (highestCompletedHigher === -1) return null;

  return {
    earliestIncompleteOrder: earliestIncomplete.orderIndex,
    earliestIncompleteTitle: earliestIncomplete.title,
    completedHigherOrder: highestCompletedHigher,
  };
}
