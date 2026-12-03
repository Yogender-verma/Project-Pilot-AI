import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeReadiness,
  computeSkillGap,
  computeStreakFromDates,
  getLocalDateString,
  type RoleSkillInput,
  type UserSkillConfidence,
} from '@/lib/readiness/pure';
import { computeAndSaveReadiness, projectImpact } from '@/lib/readiness';
import { NoValidDreamRoleError } from '@/lib/readiness/pure';
import { buildSkillAliasCatalog, matchSkills, type SkillCatalogEntry } from '@/lib/skills/match';
import { prisma } from '@/lib/prisma';
import { invalidateConfigCache } from '@/lib/config';

vi.mock('@/lib/prisma', () => ({
  prisma: {
    appConfig: { findMany: vi.fn() },
    user: { findUnique: vi.fn() },
    role: { findUnique: vi.fn(), findFirst: vi.fn() },
    activityDay: { findMany: vi.fn() },
    readinessSnapshot: { findFirst: vi.fn(), create: vi.fn() },
    projectTemplateSkill: { findMany: vi.fn() },
    $queryRaw: vi.fn(),
  },
}));

function getAppConfigRows() {
  const raw = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'data', 'config', 'app-config.json'), 'utf8'),
  ) as Array<{ key: string; value: unknown }>;
  return raw.map((item) => ({ key: item.key, value: item.value }));
}

const SAMPLE_ROLE_SKILLS: RoleSkillInput[] = [
  { skillId: 'sk-1', slug: 'nodejs', name: 'Node.js', weight: 10, isCore: true },
  { skillId: 'sk-2', slug: 'postgresql', name: 'PostgreSQL', weight: 8, isCore: true },
  { skillId: 'sk-3', slug: 'docker', name: 'Docker', weight: 5, isCore: false },
];

const SAMPLE_TEMPLATES = [
  { id: 'tpl-1', readinessImpact: 40 },
  { id: 'tpl-2', readinessImpact: 60 },
];

const CONSISTENCY_CFG = { windowDays: 30, streakBonusPerDay: 2, maxStreakBonus: 20 };
const DEFAULT_WEIGHTS = { skills: 45, projects: 35, consistency: 20, coreSkillMultiplier: 1.5 };

describe('Phase 4: Role gap, streak, readiness, and benchmark', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invalidateConfigCache();
  });

  it('returns 0 for an empty profile and 100 for a full profile', () => {
    const empty = computeReadiness({
      roleSkills: SAMPLE_ROLE_SKILLS,
      userSkillsMap: new Map(),
      templates: SAMPLE_TEMPLATES,
      userProjects: [],
      activityDays: [],
      currentStreak: 0,
      weights: DEFAULT_WEIGHTS,
      consistencyConfig: CONSISTENCY_CFG,
      todayIso: '2026-03-31',
    });
    expect(empty).toEqual({ total: 0, skillsScore: 0, projectsScore: 0, consistencyScore: 0 });

    const fullSkills = new Map<string, UserSkillConfidence>([
      ['sk-1', { confidence: 1 }],
      ['sk-2', { confidence: 1 }],
      ['sk-3', { confidence: 1 }],
    ]);
    const fullDays = Array.from({ length: 30 }, (_, idx) => {
      const d = new Date(Date.UTC(2026, 2, 2 + idx));
      return { date: d, commits: 1, milestones: 0 };
    });

    const full = computeReadiness({
      roleSkills: SAMPLE_ROLE_SKILLS,
      userSkillsMap: fullSkills,
      templates: SAMPLE_TEMPLATES,
      userProjects: [
        { templateId: 'tpl-1', status: 'COMPLETED', progressPct: 100 },
        { templateId: 'tpl-2', status: 'COMPLETED', progressPct: 100 },
      ],
      activityDays: fullDays,
      currentStreak: 30,
      weights: DEFAULT_WEIGHTS,
      consistencyConfig: CONSISTENCY_CFG,
      todayIso: '2026-03-31',
    });
    expect(full).toEqual({ total: 100, skillsScore: 100, projectsScore: 100, consistencyScore: 100 });
  });

  it('changes total when config weights change and clamps to [0, 100]', () => {
    const partialSkills = new Map<string, UserSkillConfidence>([
      ['sk-1', { confidence: 1.5 }], // clamped to 1.0
      ['sk-2', { confidence: 0.4 }],
    ]);

    const skillsHeavy = computeReadiness({
      roleSkills: SAMPLE_ROLE_SKILLS,
      userSkillsMap: partialSkills,
      templates: SAMPLE_TEMPLATES,
      userProjects: [],
      activityDays: [],
      currentStreak: 0,
      weights: { skills: 80, projects: 10, consistency: 10, coreSkillMultiplier: 1.5 },
      consistencyConfig: CONSISTENCY_CFG,
      todayIso: '2026-03-31',
    });

    const projectsHeavy = computeReadiness({
      roleSkills: SAMPLE_ROLE_SKILLS,
      userSkillsMap: partialSkills,
      templates: SAMPLE_TEMPLATES,
      userProjects: [],
      activityDays: [],
      currentStreak: 0,
      weights: { skills: 10, projects: 80, consistency: 10, coreSkillMultiplier: 1.5 },
      consistencyConfig: CONSISTENCY_CFG,
      todayIso: '2026-03-31',
    });

    expect(skillsHeavy.total).toBeGreaterThan(projectsHeavy.total);
    expect(skillsHeavy.total).toBeLessThanOrEqual(100);
    expect(projectsHeavy.total).toBeGreaterThanOrEqual(0);
  });

  it('sorts skill gap by weight desc then isCore and classifies weak vs missing', () => {
    const gap = computeSkillGap(
      SAMPLE_ROLE_SKILLS,
      new Map([
        ['sk-1', { confidence: 0.9 }],
        ['sk-2', { confidence: 0.4 }],
      ]),
      0.65,
    );

    expect(gap.have.map((s) => s.slug)).toEqual(['nodejs']);
    expect(gap.weak.map((s) => s.slug)).toEqual(['postgresql']);
    expect(gap.missing.map((s) => s.slug)).toEqual(['docker']);
  });

  it('handles streaks across timezone boundaries, month ends, and zero-activity days', () => {
    // Same UTC instant: 2026-03-31T20:00:00Z
    const instant = new Date('2026-03-31T20:00:00.000Z');
    expect(getLocalDateString(instant, 'Asia/Kolkata')).toBe('2026-04-01');
    expect(getLocalDateString(instant, 'America/New_York')).toBe('2026-03-31');

    // Continuous across Feb 28 -> Mar 01 -> Mar 02 (non-leap year 2026) and Mar 30 -> Apr 01
    const streakAcrossMonth = computeStreakFromDates(
      ['2026-02-27', '2026-02-28', '2026-03-01', '2026-03-02'],
      '2026-03-02',
    );
    expect(streakAcrossMonth).toEqual({ currentStreak: 4, longestStreak: 4 });

    // Zero-activity gap on 2026-03-31 breaks earlier streak
    const brokenStreak = computeStreakFromDates(
      ['2026-03-28', '2026-03-29', '2026-03-30', '2026-04-01'],
      '2026-04-01',
    );
    expect(brokenStreak).toEqual({ currentStreak: 1, longestStreak: 3 });
  });

  it('saves ReadinessSnapshot only when total changes and computes projectImpact', async () => {
    vi.mocked(prisma.appConfig.findMany).mockResolvedValue(getAppConfigRows() as never);
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'u1',
      targetRoleId: 'r1',
      timezone: 'UTC',
      userSkills: [{ skillId: 'sk-1', confidence: 1, evidence: [] }],
      userProjects: [],
    } as never);
    vi.mocked(prisma.role.findUnique).mockResolvedValue({
      id: 'r1',
      slug: 'backend',
      name: 'Backend Developer',
      skills: SAMPLE_ROLE_SKILLS.map((rs) => ({
        skillId: rs.skillId,
        weight: rs.weight,
        isCore: rs.isCore,
        skill: { id: rs.skillId, slug: rs.slug, name: rs.name },
      })),
      templates: SAMPLE_TEMPLATES,
    } as never);
    vi.mocked(prisma.$queryRaw).mockResolvedValue([{ current_streak: 0, longest_streak: 0 }] as never);
    vi.mocked(prisma.activityDay.findMany).mockResolvedValue([] as never);
    vi.mocked(prisma.readinessSnapshot.findFirst).mockResolvedValueOnce(null);
    vi.mocked(prisma.readinessSnapshot.create).mockResolvedValue({} as never);

    const first = await computeAndSaveReadiness('u1');
    expect(prisma.readinessSnapshot.create).toHaveBeenCalledTimes(1);

    // Second run with unchanged total must NOT insert a duplicate snapshot
    vi.mocked(prisma.readinessSnapshot.findFirst).mockResolvedValueOnce({
      total: first.readiness.total,
    } as never);
    await computeAndSaveReadiness('u1');
    expect(prisma.readinessSnapshot.create).toHaveBeenCalledTimes(1);

    // projectImpact simulates completing tpl-2
    vi.mocked(prisma.projectTemplateSkill.findMany).mockResolvedValue([
      { skillId: 'sk-2' },
    ] as never);
    const delta = await projectImpact('tpl-2', 'u1');
    expect(delta).toBeGreaterThan(0);
  });

  it('throws NoValidDreamRoleError when targetRoleId is missing or stale instead of falling back to another role', async () => {
    vi.mocked(prisma.appConfig.findMany).mockResolvedValue(getAppConfigRows() as never);
    vi.mocked(prisma.$queryRaw).mockResolvedValue([{ current_streak: 0, longest_streak: 0 }] as never);
    vi.mocked(prisma.activityDay.findMany).mockResolvedValue([] as never);

    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
      id: 'u-no-role',
      targetRoleId: null,
      timezone: 'UTC',
      userSkills: [],
      userProjects: [],
    } as never);

    await expect(computeAndSaveReadiness('u-no-role')).rejects.toBeInstanceOf(NoValidDreamRoleError);
    expect(prisma.role.findFirst).not.toHaveBeenCalled();

    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
      id: 'u-stale-role',
      targetRoleId: 'deleted-role-id',
      timezone: 'UTC',
      userSkills: [],
      userProjects: [],
    } as never);
    vi.mocked(prisma.role.findUnique).mockResolvedValueOnce(null);

    await expect(computeAndSaveReadiness('u-stale-role')).rejects.toBeInstanceOf(NoValidDreamRoleError);
    expect(prisma.role.findFirst).not.toHaveBeenCalled();

    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
      id: 'u-inactive-role',
      targetRoleId: 'inactive-role-id',
      timezone: 'UTC',
      userSkills: [],
      userProjects: [],
    } as never);
    vi.mocked(prisma.role.findUnique).mockResolvedValueOnce({
      id: 'inactive-role-id',
      slug: 'old-role',
      name: 'Old Role',
      isActive: false,
      skills: [],
      templates: [],
    } as never);

    await expect(computeAndSaveReadiness('u-inactive-role')).rejects.toBeInstanceOf(NoValidDreamRoleError);
    expect(prisma.role.findFirst).not.toHaveBeenCalled();
  });

  it('benchmark: extraction + gap + readiness for 5,000 tokens and 500 role skills runs under 100ms', () => {
    const catalogEntries: SkillCatalogEntry[] = Array.from({ length: 500 }, (_, i) => ({
      id: `sk-${i}`,
      slug: `skill-${i}`,
      name: `Skill${i}`,
      category: 'Cat',
      aliases: [`alias${i}`, `tech stack ${i}`],
      contextHints: [],
    }));
    const catalog = buildSkillAliasCatalog(catalogEntries);
    const roleSkills: RoleSkillInput[] = catalogEntries.map((s, i) => ({
      skillId: s.id,
      slug: s.slug,
      name: s.name,
      weight: (i % 10) + 1,
      isCore: i % 5 === 0,
    }));

    // Build 5,000-token profile text
    const tokens: string[] = [];
    for (let i = 0; i < 5000; i++) {
      tokens.push(i % 10 === 0 ? `skill${Math.floor(i / 10) % 250}` : 'engineering');
    }
    const text = tokens.join(' ');

    const start = performance.now();
    const matched = matchSkills(text, catalog);
    const userMap = new Map<string, UserSkillConfidence>();
    for (const [id] of matched.entries()) {
      userMap.set(id, { confidence: 0.85 });
    }
    const gap = computeSkillGap(roleSkills, userMap, 0.65);
    const readiness = computeReadiness({
      roleSkills,
      userSkillsMap: userMap,
      templates: [{ id: 't1', readinessImpact: 10 }],
      userProjects: [{ templateId: 't1', status: 'COMPLETED', progressPct: 100 }],
      activityDays: [{ date: new Date('2026-03-31'), commits: 2, milestones: 1 }],
      currentStreak: 1,
      weights: DEFAULT_WEIGHTS,
      consistencyConfig: CONSISTENCY_CFG,
      todayIso: '2026-03-31',
    });
    const elapsedMs = performance.now() - start;

    console.log(
      `[BENCHMARK] 5,000 tokens + 500 role skills (extract+gap+readiness): ${elapsedMs.toFixed(2)}ms (total=${readiness.total})`,
    );

    expect(gap.have.length).toBe(250);
    expect(gap.missing.length).toBe(250);
    expect(readiness.total).toBeGreaterThan(0);
    expect(elapsedMs).toBeLessThan(100);
  });
});
