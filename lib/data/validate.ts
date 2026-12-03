import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import {
  APP_CONFIG_SCHEMAS,
  CONFIG_KEYS,
  configFileSchema,
  projectsFileSchema,
  roleDataSchema,
  skillsFileSchema,
  youtubeFileSchema,
  type ConfigKey,
  type ConfigValues,
} from '../config/schemas';

export interface ValidatedSkillResource {
  title: string;
  url: string;
  type: 'docs' | 'guide' | 'course' | 'reference';
}

export interface ValidatedSkillItem {
  slug: string;
  name: string;
  category: string;
  aliases: string[];
  contextHints: string[];
  resources: ValidatedSkillResource[];
  isActive: boolean;
}

export interface ValidatedRoleItem {
  slug: string;
  name: string;
  description?: string;
  isActive: boolean;
  skills: Array<{ skillSlug: string; weight: number; isCore: boolean }>;
}

export interface ValidatedProjectTheory {
  plan: string;
  techStack: Array<{ name: string; why: string }>;
  architecture: string;
  steps: Array<{
    stepNumber: number;
    title: string;
    whatToBuild: string;
    commonMistakes: string[];
  }>;
}

export interface ValidatedProjectsFile {
  roleSlug: string;
  templates: Array<{
    level: 'EASY' | 'MEDIUM' | 'HARD';
    orderIndex: number;
    title: string;
    summary: string;
    guide: string;
    theory?: ValidatedProjectTheory;
    estimatedHours?: number | null;
    readinessImpact: number;
    skillSlugs: string[];
    milestones: Array<{
      orderIndex: number;
      title: string;
      commitMessage?: string;
      description?: string;
      expectedOutcome?: string;
      detectionHint?: string;
    }>;
  }>;
}

export interface ValidatedYoutubeItem {
  kind: 'PROJECT' | 'SKILL';
  targetSlug: string;
  roleSlug?: string;
  level?: 'EASY' | 'MEDIUM' | 'HARD';
  orderIndex?: number;
  url: string;
  title: string;
  channel?: string;
  qualityScore: number;
  hidden?: boolean;
}

export interface ValidatedDataBundle {
  configEntries: Array<{ key: ConfigKey; description?: string; value: ConfigValues[ConfigKey] }>;
  configMap: ConfigValues;
  skills: ValidatedSkillItem[];
  roles: ValidatedRoleItem[];
  projectsByRole: Map<string, ValidatedProjectsFile>;
  youtubeLinks: ValidatedYoutubeItem[];
}

export function normalizeAliasKey(raw: string): string {
  return raw
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function readJsonFiles(dirPath: string): Array<{ file: string; data: unknown }> {
  if (!fs.existsSync(dirPath)) return [];
  const entries = fs
    .readdirSync(dirPath, { withFileTypes: true })
    .filter((d) => d.isFile() && d.name.endsWith('.json'))
    .sort((a, b) => a.name.localeCompare(b.name));

  return entries.map((entry) => {
    const fullPath = path.join(dirPath, entry.name);
    const raw = fs.readFileSync(fullPath, 'utf8');
    try {
      return { file: fullPath, data: JSON.parse(raw) };
    } catch (err) {
      throw new Error(
        `Invalid JSON in ${fullPath}: ${err instanceof Error ? err.message : 'parse error'}`,
      );
    }
  });
}

export function validateDataDirectory(rootDir: string = process.cwd()): ValidatedDataBundle {
  const dataDir = path.join(rootDir, 'data');
  const errors: string[] = [];

  // 1. Config files
  const configFiles = readJsonFiles(path.join(dataDir, 'config'));
  if (configFiles.length === 0) {
    errors.push('No JSON files found in data/config/.');
  }
  const configEntries: Array<{ key: ConfigKey; description?: string; value: ConfigValues[ConfigKey] }> = [];
  const configSeen = new Set<ConfigKey>();
  const configPartial = {} as Record<ConfigKey, unknown>;

  for (const { file, data } of configFiles) {
    const parsed = configFileSchema.safeParse(data);
    if (!parsed.success) {
      errors.push(`${file}: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
      continue;
    }
    for (const item of parsed.data) {
      if (configSeen.has(item.key)) {
        errors.push(`Duplicate AppConfig key "${item.key}" in ${file}.`);
        continue;
      }
      const valParsed = APP_CONFIG_SCHEMAS[item.key].safeParse(item.value);
      if (!valParsed.success) {
        errors.push(
          `Invalid AppConfig "${item.key}" in ${file}: ${valParsed.error.issues
            .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
            .join('; ')}`,
        );
        continue;
      }
      configSeen.add(item.key);
      configPartial[item.key] = valParsed.data;
      configEntries.push({
        key: item.key,
        description: item.description,
        value: valParsed.data as ConfigValues[ConfigKey],
      });
    }
  }

  for (const key of CONFIG_KEYS) {
    if (!configSeen.has(key)) {
      errors.push(`Missing required AppConfig key "${key}" across data/config/*.json.`);
    }
  }

  // 2. Skills files + duplicate slug / alias checks
  const skillFiles = readJsonFiles(path.join(dataDir, 'skills'));
  if (skillFiles.length === 0) {
    errors.push('No JSON files found in data/skills/.');
  }
  const skills: ValidatedSkillItem[] = [];
  const skillSlugSet = new Set<string>();
  const aliasOwnerMap = new Map<string, string>();

  for (const { file, data } of skillFiles) {
    const parsed = skillsFileSchema.safeParse(data);
    if (!parsed.success) {
      errors.push(`${file}: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
      continue;
    }
    for (const skill of parsed.data) {
      if (skillSlugSet.has(skill.slug)) {
        errors.push(`Duplicate skill slug "${skill.slug}" in ${file}.`);
        continue;
      }
      skillSlugSet.add(skill.slug);

      const candidateTerms = new Set<string>([
        normalizeAliasKey(skill.name),
        ...skill.aliases.map(normalizeAliasKey),
      ]);
      for (const term of candidateTerms) {
        if (!term) continue;
        const existingOwner = aliasOwnerMap.get(term);
        if (existingOwner && existingOwner !== skill.slug) {
          errors.push(
            `Duplicate alias/term "${term}" shared by skills "${existingOwner}" and "${skill.slug}" (${file}).`,
          );
        } else {
          aliasOwnerMap.set(term, skill.slug);
        }
      }

      if (skill.resources.length < 2) {
        errors.push(
          `Skill "${skill.slug}" (${file}) must include at least 2 curated https:// resources.`,
        );
      }

      skills.push(skill);
    }
  }

  // 3. Roles files
  const roleFiles = readJsonFiles(path.join(dataDir, 'roles'));
  if (roleFiles.length === 0) {
    errors.push('No JSON files found in data/roles/.');
  }
  const roles: ValidatedRoleItem[] = [];
  const roleSlugSet = new Set<string>();

  for (const { file, data } of roleFiles) {
    const parsed = roleDataSchema.safeParse(data);
    if (!parsed.success) {
      errors.push(`${file}: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
      continue;
    }
    const role = parsed.data;
    if (roleSlugSet.has(role.slug)) {
      errors.push(`Duplicate role slug "${role.slug}" in ${file}.`);
      continue;
    }
    roleSlugSet.add(role.slug);

    const roleSkillSeen = new Set<string>();
    for (const rs of role.skills) {
      if (!skillSlugSet.has(rs.skillSlug)) {
        errors.push(`Role "${role.slug}" references unknown skillSlug "${rs.skillSlug}" in ${file}.`);
      }
      if (roleSkillSeen.has(rs.skillSlug)) {
        errors.push(`Role "${role.slug}" lists duplicate skillSlug "${rs.skillSlug}" in ${file}.`);
      }
      roleSkillSeen.add(rs.skillSlug);
    }

    roles.push(role);
  }

  // 4. Projects files
  const projectFiles = readJsonFiles(path.join(dataDir, 'projects'));
  const projectsByRole = new Map<string, ValidatedProjectsFile>();
  const roadmapCfg = configPartial.roadmap as ConfigValues['roadmap'] | undefined;
  const expectedPerLevel =
    typeof roadmapCfg?.projectsPerLevel === 'number' ? roadmapCfg.projectsPerLevel : null;
  const expectedMilestonesPerProject =
    typeof roadmapCfg?.milestonesPerProject === 'number' ? roadmapCfg.milestonesPerProject : null;

  for (const { file, data } of projectFiles) {
    const parsed = projectsFileSchema.safeParse(data);
    if (!parsed.success) {
      errors.push(`${file}: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
      continue;
    }
    const projFile = parsed.data;
    if (!roleSlugSet.has(projFile.roleSlug)) {
      errors.push(`Projects file ${file} references unknown roleSlug "${projFile.roleSlug}".`);
    }
    if (projectsByRole.has(projFile.roleSlug)) {
      errors.push(`Duplicate projects file for roleSlug "${projFile.roleSlug}" (${file}).`);
    }
    projectsByRole.set(projFile.roleSlug, projFile);

    const levelCounts: Record<'EASY' | 'MEDIUM' | 'HARD', number> = {
      EASY: 0,
      MEDIUM: 0,
      HARD: 0,
    };
    const slotKeys = new Set<string>();

    for (const tpl of projFile.templates) {
      levelCounts[tpl.level] += 1;
      const slot = `${tpl.level}:${tpl.orderIndex}`;
      if (slotKeys.has(slot)) {
        errors.push(`Duplicate template slot ${slot} in ${file}.`);
      }
      slotKeys.add(slot);

      for (const sSlug of tpl.skillSlugs) {
        if (!skillSlugSet.has(sSlug)) {
          errors.push(
            `Project "${tpl.title}" (${projFile.roleSlug}) references unknown skillSlug "${sSlug}".`,
          );
        }
      }

      if (expectedMilestonesPerProject !== null && tpl.milestones.length !== expectedMilestonesPerProject) {
        errors.push(
          `Project "${tpl.title}" (${projFile.roleSlug}) has ${tpl.milestones.length} milestones; expected ${expectedMilestonesPerProject} (from roadmap.milestonesPerProject).`,
        );
      }

      const milestoneOrders = new Set<number>();
      const commitMsgs = new Set<string>();
      for (const ms of tpl.milestones) {
        if (milestoneOrders.has(ms.orderIndex)) {
          errors.push(
            `Project "${tpl.title}" (${projFile.roleSlug}) has duplicate milestone orderIndex ${ms.orderIndex}.`,
          );
        }
        milestoneOrders.add(ms.orderIndex);

        if (!ms.commitMessage || !/^[a-z]+(\([a-z0-9-]+\))?:\s+\S/.test(ms.commitMessage.trim())) {
          errors.push(
            `Project "${tpl.title}" (${projFile.roleSlug}) milestone #${ms.orderIndex} requires a conventional commitMessage (e.g. "feat: ...").`,
          );
        } else {
          const normCommit = ms.commitMessage.trim().toLowerCase();
          if (commitMsgs.has(normCommit)) {
            errors.push(
              `Project "${tpl.title}" (${projFile.roleSlug}) has duplicate commitMessage "${ms.commitMessage}".`,
            );
          }
          commitMsgs.add(normCommit);
        }

        if (!ms.expectedOutcome || !ms.expectedOutcome.trim()) {
          errors.push(
            `Project "${tpl.title}" (${projFile.roleSlug}) milestone #${ms.orderIndex} requires a non-empty expectedOutcome.`,
          );
        }
      }

      if (!tpl.theory) {
        errors.push(`Project "${tpl.title}" (${projFile.roleSlug}) is missing required theory section.`);
      } else {
        const stepNumbers = new Set(tpl.theory.steps.map((s) => s.stepNumber));
        const maxSteps = expectedMilestonesPerProject ?? 5;
        for (let n = 1; n <= maxSteps; n += 1) {
          if (!stepNumbers.has(n)) {
            errors.push(
              `Project "${tpl.title}" (${projFile.roleSlug}) theory.steps is missing stepNumber ${n}.`,
            );
          }
        }
      }
    }

    if (expectedPerLevel !== null) {
      for (const lvl of ['EASY', 'MEDIUM', 'HARD'] as const) {
        if (levelCounts[lvl] !== expectedPerLevel) {
          errors.push(
            `Role "${projFile.roleSlug}" has ${levelCounts[lvl]} ${lvl} projects; expected ${expectedPerLevel} (from roadmap.projectsPerLevel).`,
          );
        }
      }
    }
  }

  for (const role of roles) {
    if (!projectsByRole.has(role.slug)) {
      errors.push(`Role "${role.slug}" has no matching projects file in data/projects/.`);
    }
  }

  // 5. YouTube files (validated against skills and project templates)
  const youtubeFiles = readJsonFiles(path.join(dataDir, 'youtube'));
  const youtubeLinks: ValidatedYoutubeItem[] = [];
  const seenYoutubeKeys = new Set<string>();
  for (const { file, data } of youtubeFiles) {
    const parsed = youtubeFileSchema.safeParse(data);
    if (!parsed.success) {
      errors.push(`${file}: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
      continue;
    }
    for (const item of parsed.data) {
      if (item.kind === 'SKILL' && !skillSlugSet.has(item.targetSlug)) {
        errors.push(`YouTube link in ${file} references unknown skill "${item.targetSlug}".`);
      }
      if (item.kind === 'PROJECT') {
        if (!item.roleSlug || !roleSlugSet.has(item.roleSlug)) {
          errors.push(`YouTube link in ${file} references unknown role "${item.roleSlug ?? ''}".`);
        } else if (item.level && item.orderIndex) {
          const projFile = projectsByRole.get(item.roleSlug);
          const foundTpl = projFile?.templates.some(
            (t) => t.level === item.level && t.orderIndex === item.orderIndex,
          );
          if (!foundTpl) {
            errors.push(
              `YouTube link in ${file} references unknown project "${item.roleSlug}:${item.level}:${item.orderIndex}".`,
            );
          }
        }
      }
      const dedupeKey = `${item.kind}:${item.targetSlug}:${item.url}`;
      if (seenYoutubeKeys.has(dedupeKey)) {
        errors.push(`Duplicate YouTube link entry "${dedupeKey}" in ${file}.`);
      }
      seenYoutubeKeys.add(dedupeKey);
      youtubeLinks.push(item);
    }
  }

  if (errors.length > 0) {
    throw new Error(`Data validation failed with ${errors.length} error(s):\n- ${errors.join('\n- ')}`);
  }

  return {
    configEntries,
    configMap: configPartial as ConfigValues,
    skills,
    roles,
    projectsByRole,
    youtubeLinks,
  };
}
