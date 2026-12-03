import 'server-only';

export type ProjectLevelValue = 'EASY' | 'MEDIUM' | 'HARD';

export interface SelectableTemplate {
  id: string;
  level: ProjectLevelValue;
  orderIndex: number;
  title: string;
  summary: string;
  estimatedHours: number | null;
  readinessImpact: number;
  skillIds: string[];
  skillNames: string[];
}

export interface SelectedTemplateResult {
  template: SelectableTemplate;
  rank: number;
  score: number;
  matchedMissingSkills: string[];
}

export interface RoadmapSelectionResult {
  selected: SelectedTemplateResult[];
  shortfalls: Array<{ level: ProjectLevelValue; requested: number; available: number }>;
}

const LEVEL_ORDER: ProjectLevelValue[] = ['EASY', 'MEDIUM', 'HARD'];

/**
 * Pure O(T log T) roadmap project selector.
 * Scores each non-completed template by:
 *   (sum of weights of user's missing/weak role skills taught) / max(1, estimatedHours),
 * breaking ties by readinessImpact desc then orderIndex asc.
 * Never invents projects; reports shortfalls if a level has fewer than needed.
 */
export function selectRoadmapTemplates(params: {
  templates: SelectableTemplate[];
  missingOrWeakSkillWeights: Map<string, { weight: number; name: string }>;
  completedTemplateIds: Set<string>;
  projectsPerLevel: number;
}): RoadmapSelectionResult {
  const { templates, missingOrWeakSkillWeights, completedTemplateIds, projectsPerLevel } = params;

  const byLevel = new Map<
    ProjectLevelValue,
    Array<{ template: SelectableTemplate; score: number; matchedMissingSkills: string[] }>
  >([
    ['EASY', []],
    ['MEDIUM', []],
    ['HARD', []],
  ]);

  for (const tpl of templates) {
    if (completedTemplateIds.has(tpl.id)) continue;

    let taughtWeight = 0;
    const matchedMissingSkills: string[] = [];
    for (const sId of tpl.skillIds) {
      const info = missingOrWeakSkillWeights.get(sId);
      if (info) {
        taughtWeight += info.weight;
        matchedMissingSkills.push(info.name);
      }
    }

    const hours = Math.max(1, tpl.estimatedHours ?? 1);
    const score = taughtWeight / hours;
    byLevel.get(tpl.level)?.push({
      template: tpl,
      score,
      matchedMissingSkills,
    });
  }

  const selected: SelectedTemplateResult[] = [];
  const shortfalls: Array<{ level: ProjectLevelValue; requested: number; available: number }> = [];
  let rank = 1;

  for (const level of LEVEL_ORDER) {
    const candidates = byLevel.get(level) ?? [];
    candidates.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.template.readinessImpact !== a.template.readinessImpact) {
        return b.template.readinessImpact - a.template.readinessImpact;
      }
      return a.template.orderIndex - b.template.orderIndex;
    });

    const picked = candidates.slice(0, projectsPerLevel);
    if (picked.length < projectsPerLevel) {
      shortfalls.push({
        level,
        requested: projectsPerLevel,
        available: picked.length,
      });
    }

    for (const item of picked) {
      selected.push({
        template: item.template,
        rank: rank++,
        score: item.score,
        matchedMissingSkills: item.matchedMissingSkills,
      });
    }
  }

  return { selected, shortfalls };
}
