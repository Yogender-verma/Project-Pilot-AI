import 'server-only';

export class NoValidDreamRoleError extends Error {
  readonly code = 'NO_VALID_DREAM_ROLE' as const;
  constructor(message = 'No valid dream role selected. Please choose your target role.') {
    super(message);
    this.name = 'NoValidDreamRoleError';
  }
}

export function isNoValidDreamRoleError(err: unknown): boolean {
  if (err instanceof NoValidDreamRoleError) return true;
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { code?: unknown; name?: unknown };
  return candidate.code === 'NO_VALID_DREAM_ROLE' || candidate.name === 'NoValidDreamRoleError';
}

export interface RoleSkillInput {
  skillId: string;
  slug: string;
  name: string;
  weight: number;
  isCore: boolean;
}

export interface UserSkillConfidence {
  confidence: number;
  dismissed?: boolean;
}

export interface SkillGapEntry {
  skillId: string;
  slug: string;
  name: string;
  weight: number;
  isCore: boolean;
  confidence: number;
}

export interface SkillGapResult {
  have: SkillGapEntry[];
  missing: SkillGapEntry[];
  weak: SkillGapEntry[];
}

export interface ProjectTemplateImpactInput {
  id: string;
  readinessImpact: number;
}

export interface UserProjectProgressInput {
  templateId: string;
  status: 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED';
  progressPct: number;
}

export interface ActivityDayInput {
  date: Date | string;
  commits: number;
  milestones: number;
}

export interface ReadinessWeights {
  skills: number;
  projects: number;
  consistency: number;
  coreSkillMultiplier: number;
}

export interface ConsistencyConfigInput {
  windowDays: number;
  streakBonusPerDay: number;
  maxStreakBonus: number;
}

export interface ReadinessBreakdown {
  total: number;
  skillsScore: number;
  projectsScore: number;
  consistencyScore: number;
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

export function getLocalDateString(date: Date, timeZone: string = 'UTC'): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  }
}

export function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const utcMs = Date.UTC(y, m - 1, d + deltaDays);
  return new Date(utcMs).toISOString().slice(0, 10);
}

/**
 * Computes the UTC midnight Date (`@db.Date`) corresponding to the first day
 * included in a `windowDays` local-timezone lookback ending today.
 */
export function getActivityWindowStartUtc(
  windowDays: number,
  timeZone: string = 'UTC',
  now: Date = new Date(),
): Date {
  const days = Math.max(1, Math.floor(windowDays));
  const todayIso = getLocalDateString(now, timeZone);
  const startIso = shiftIsoDate(todayIso, -(days - 1));
  return new Date(`${startIso}T00:00:00.000Z`);
}

/**
 * O(R log R) gap classification (linear O(R + U) pass using Map<skillId, confidence>,
 * sorted by weight desc then isCore desc).
 */
export function computeSkillGap(
  roleSkills: RoleSkillInput[],
  userSkillsMap: Map<string, UserSkillConfidence>,
  weakBelow: number,
): SkillGapResult {
  const have: SkillGapEntry[] = [];
  const missing: SkillGapEntry[] = [];
  const weak: SkillGapEntry[] = [];

  for (const rs of roleSkills) {
    const userSkill = userSkillsMap.get(rs.skillId);
    const conf =
      userSkill && !userSkill.dismissed ? clamp(userSkill.confidence, 0, 1) : 0;

    const entry: SkillGapEntry = {
      skillId: rs.skillId,
      slug: rs.slug,
      name: rs.name,
      weight: rs.weight,
      isCore: rs.isCore,
      confidence: conf,
    };

    if (conf <= 0) {
      missing.push(entry);
    } else if (conf < weakBelow) {
      weak.push(entry);
    } else {
      have.push(entry);
    }
  }

  const byImportance = (a: SkillGapEntry, b: SkillGapEntry) => {
    if (b.weight !== a.weight) return b.weight - a.weight;
    if (a.isCore !== b.isCore) return a.isCore ? -1 : 1;
    return a.slug.localeCompare(b.slug);
  };

  have.sort(byImportance);
  missing.sort(byImportance);
  weak.sort(byImportance);

  return { have, missing, weak };
}

/**
 * O(R) skills readiness percentage [0, 100].
 */
export function computeSkillsScore(
  roleSkills: RoleSkillInput[],
  userSkillsMap: Map<string, UserSkillConfidence>,
  coreSkillMultiplier: number,
): number {
  if (roleSkills.length === 0) return 0;

  let earned = 0;
  let total = 0;

  for (const rs of roleSkills) {
    const mult = !rs.isCore ? 1 : coreSkillMultiplier;
    const effectiveWeight = rs.weight * mult;
    total += effectiveWeight;

    const userSkill = userSkillsMap.get(rs.skillId);
    const conf =
      userSkill && !userSkill.dismissed ? clamp(userSkill.confidence, 0, 1) : 0;
    earned += effectiveWeight * conf;
  }

  if (total <= 0) return 0;
  return clamp((earned / total) * 100, 0, 100);
}

/**
 * O(T + P) projects readiness percentage [0, 100].
 */
export function computeProjectsScore(
  templates: ProjectTemplateImpactInput[],
  userProjects: UserProjectProgressInput[],
): number {
  if (templates.length === 0) return 0;

  const progressByTemplateId = new Map<string, UserProjectProgressInput>();
  for (const up of userProjects) {
    progressByTemplateId.set(up.templateId, up);
  }

  let totalPossible = 0;
  let earned = 0;

  for (const tpl of templates) {
    const impact = Math.max(0, tpl.readinessImpact);
    totalPossible += impact;
    const up = progressByTemplateId.get(tpl.id);
    if (!up) continue;

    if (up.status === 'COMPLETED' || up.progressPct >= 100) {
      earned += impact;
    } else if (up.progressPct > 0) {
      earned += impact * (clamp(up.progressPct, 0, 100) / 100);
    }
  }

  if (totalPossible <= 0) return 0;
  return clamp((earned / totalPossible) * 100, 0, 100);
}

/**
 * Pure streak computation mirroring the PostgreSQL gaps-and-islands query
 * over YYYY-MM-DD dates in the user's timezone.
 */
export function computeStreakFromDates(
  activeIsoDates: string[],
  todayIso: string,
): { currentStreak: number; longestStreak: number } {
  const unique = Array.from(
    new Set(activeIsoDates.filter((d) => d <= todayIso)),
  ).sort();

  if (unique.length === 0) {
    return { currentStreak: 0, longestStreak: 0 };
  }

  let longestStreak = 1;
  let run = 1;
  let lastRunEnd = unique[0];
  let currentStreak = 0;

  const yesterdayIso = shiftIsoDate(todayIso, -1);

  for (let i = 1; i < unique.length; i++) {
    const expectedNext = shiftIsoDate(unique[i - 1], 1);
    if (unique[i] === expectedNext) {
      run += 1;
    } else {
      if (lastRunEnd === todayIso || lastRunEnd === yesterdayIso) {
        currentStreak = run;
      }
      run = 1;
    }
    lastRunEnd = unique[i];
    if (run > longestStreak) longestStreak = run;
  }

  if (lastRunEnd === todayIso || lastRunEnd === yesterdayIso) {
    currentStreak = run;
  }

  return { currentStreak, longestStreak };
}

/**
 * Consistency percentage [0, 100] from active days in window + streak bonus.
 */
export function computeConsistencyScore(
  activityDays: ActivityDayInput[],
  currentStreak: number,
  config: ConsistencyConfigInput,
  todayIso: string,
): number {
  const windowStartIso = shiftIsoDate(todayIso, -(config.windowDays - 1));
  const activeInWindow = new Set<string>();

  for (const day of activityDays) {
    if ((day.commits || 0) + (day.milestones || 0) <= 0) continue;
    const iso =
      typeof day.date === 'string'
        ? day.date.slice(0, 10)
        : day.date.toISOString().slice(0, 10);
    if (iso >= windowStartIso && iso <= todayIso) {
      activeInWindow.add(iso);
    }
  }

  if (activeInWindow.size === 0 && currentStreak === 0) {
    return 0;
  }

  const ratioPct =
    config.windowDays > 0
      ? Math.min(1, activeInWindow.size / config.windowDays) * 100
      : 0;
  const streakBonus = Math.min(
    config.maxStreakBonus,
    Math.max(0, currentStreak) * config.streakBonusPerDay,
  );

  return clamp(ratioPct + streakBonus, 0, 100);
}

/**
 * Combines component percentages using AppConfig weights (summing to 100)
 * and returns clamped integer scores [0, 100].
 */
export function computeReadiness(params: {
  roleSkills: RoleSkillInput[];
  userSkillsMap: Map<string, UserSkillConfidence>;
  templates: ProjectTemplateImpactInput[];
  userProjects: UserProjectProgressInput[];
  activityDays: ActivityDayInput[];
  currentStreak: number;
  weights: ReadinessWeights;
  consistencyConfig: ConsistencyConfigInput;
  todayIso: string;
}): ReadinessBreakdown {
  const skillsRaw = computeSkillsScore(
    params.roleSkills,
    params.userSkillsMap,
    params.weights.coreSkillMultiplier,
  );
  const projectsRaw = computeProjectsScore(params.templates, params.userProjects);
  const consistencyRaw = computeConsistencyScore(
    params.activityDays,
    params.currentStreak,
    params.consistencyConfig,
    params.todayIso,
  );

  const totalRaw =
    (skillsRaw * params.weights.skills +
      projectsRaw * params.weights.projects +
      consistencyRaw * params.weights.consistency) /
    100;

  return {
    total: Math.round(clamp(totalRaw, 0, 100)),
    skillsScore: Math.round(clamp(skillsRaw, 0, 100)),
    projectsScore: Math.round(clamp(projectsRaw, 0, 100)),
    consistencyScore: Math.round(clamp(consistencyRaw, 0, 100)),
  };
}
