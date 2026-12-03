import 'server-only';

export type EvidenceOrigin =
  | 'RESUME'
  | 'GITHUB'
  | 'LINKEDIN'
  | 'MANUAL'
  | 'LEARNED'
  | 'PORTFOLIO';
export type PersistedSkillSource =
  | 'RESUME'
  | 'GITHUB'
  | 'MANUAL'
  | 'LEARNED'
  | 'PORTFOLIO';

export interface SkillEvidenceItem {
  source: EvidenceOrigin;
  detail: string;
}

export interface ExtractedSkill {
  skillId: string;
  source: EvidenceOrigin;
  confidence: number; // raw per-occurrence confidence in [0, 1]
  evidence: SkillEvidenceItem[];
}

export interface MergedSkill {
  skillId: string;
  source: PersistedSkillSource;
  confidence: number;
  needsConfirmation: boolean;
  evidence: SkillEvidenceItem[];
}

export interface SourceWeightsConfig {
  resume: number;
  github: number;
  linkedin: number;
  portfolio?: number;
  manual: number;
  learned: number;
}

export interface ExtractionThresholdsConfig {
  dropBelow: number;
  acceptAt: number;
}

function getSourceWeight(source: EvidenceOrigin, weights: SourceWeightsConfig): number {
  switch (source) {
    case 'RESUME':
      return weights.resume;
    case 'GITHUB':
      return weights.github;
    case 'LINKEDIN':
      return weights.linkedin;
    case 'PORTFOLIO':
      return weights.portfolio ?? weights.resume;
    case 'MANUAL':
      return weights.manual;
    case 'LEARNED':
      return weights.learned;
  }
}

function pickPrimaryPersistedSource(origins: Set<EvidenceOrigin>): PersistedSkillSource {
  if (origins.has('MANUAL')) return 'MANUAL';
  if (origins.has('LEARNED')) return 'LEARNED';
  if (origins.has('GITHUB')) return 'GITHUB';
  if (origins.has('PORTFOLIO') && !origins.has('RESUME')) return 'PORTFOLIO';
  return 'RESUME';
}

/**
 * Combines extracted skills across sources in O(K) using noisy-or:
 *   confidence = 1 - product(1 - weighted_c_i)
 * Filters below thresholds.dropBelow and flags items in
 * [dropBelow, acceptAt) as needsConfirmation.
 */
export function mergeSkills(
  lists: ExtractedSkill[][],
  sourceWeights: SourceWeightsConfig,
  thresholds: ExtractionThresholdsConfig,
): MergedSkill[] {
  const grouped = new Map<
    string,
    {
      origins: Set<EvidenceOrigin>;
      complementProduct: number;
      evidence: SkillEvidenceItem[];
      evidenceKeys: Set<string>;
    }
  >();

  for (const list of lists) {
    for (const item of list) {
      const clampedRaw = Math.min(1, Math.max(0, item.confidence));
      const weighted = Math.min(1, Math.max(0, clampedRaw * getSourceWeight(item.source, sourceWeights)));

      let group = grouped.get(item.skillId);
      if (!group) {
        group = {
          origins: new Set<EvidenceOrigin>(),
          complementProduct: 1,
          evidence: [],
          evidenceKeys: new Set<string>(),
        };
        grouped.set(item.skillId, group);
      }

      group.origins.add(item.source);
      group.complementProduct *= 1 - weighted;

      for (const ev of item.evidence) {
        const dedupeKey = `${ev.source}:${ev.detail}`;
        if (!group.evidenceKeys.has(dedupeKey)) {
          group.evidenceKeys.add(dedupeKey);
          group.evidence.push(ev);
        }
      }
    }
  }

  const merged: MergedSkill[] = [];
  for (const [skillId, group] of grouped.entries()) {
    const confidence = Number((1 - group.complementProduct).toFixed(4));
    const isManualOrLearned = group.origins.has('MANUAL') || group.origins.has('LEARNED');

    if (!isManualOrLearned && confidence < thresholds.dropBelow) {
      continue;
    }

    const needsConfirmation = !isManualOrLearned && confidence < thresholds.acceptAt;
    merged.push({
      skillId,
      source: pickPrimaryPersistedSource(group.origins),
      confidence,
      needsConfirmation,
      evidence: group.evidence,
    });
  }

  merged.sort((a, b) => b.confidence - a.confidence);
  return merged;
}
