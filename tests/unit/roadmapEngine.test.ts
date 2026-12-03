import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { selectRoadmapTemplates, type SelectableTemplate } from '@/lib/roadmap/select';
import {
  computeRoadmapSkillsHash,
  generateRoadmapForUser,
  updateManualMilestone,
} from '@/lib/roadmap';
import { prisma } from '@/lib/prisma';
import { invalidateConfigCache } from '@/lib/config';
import { computeAndSaveReadiness } from '@/lib/readiness';

vi.mock('@/lib/prisma', () => ({
  prisma: {
    appConfig: { findMany: vi.fn() },
    user: { findUnique: vi.fn() },
    role: { findUnique: vi.fn(), findFirst: vi.fn() },
    userRoadmap: { findUnique: vi.fn(), upsert: vi.fn() },
    userProject: { createMany: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    userMilestone: { findFirst: vi.fn(), update: vi.fn(), findMany: vi.fn(), createMany: vi.fn() },
    activityDay: { upsert: vi.fn() },
    $transaction: vi.fn(),
  },
}));

vi.mock('@/lib/readiness', () => ({
  computeAndSaveReadiness: vi.fn(),
}));

vi.mock('@/lib/ai/client', () => ({
  generateStructuredJson: vi.fn(async ({ fallback }: { fallback: () => unknown }) => ({
    data: fallback(),
    isFallback: true,
  })),
}));

function getAppConfigRows() {
  const raw = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'data', 'config', 'app-config.json'), 'utf8'),
  ) as Array<{ key: string; value: unknown }>;
  return raw.map((item) => ({ key: item.key, value: item.value }));
}

describe('Phase 5: Idempotent roadmap selection and persistence', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invalidateConfigCache();
  });

  it('selects templates by missing skill weight / hours, skips completed, and reports shortfalls', () => {
    const templates: SelectableTemplate[] = [
      { id: 'e1', level: 'EASY', orderIndex: 1, title: 'E1', summary: '', estimatedHours: 10, readinessImpact: 4, skillIds: ['s1'], skillNames: ['S1'] },
      { id: 'e2', level: 'EASY', orderIndex: 2, title: 'E2', summary: '', estimatedHours: 5, readinessImpact: 4, skillIds: ['s1', 's2'], skillNames: ['S1', 'S2'] },
      { id: 'e3', level: 'EASY', orderIndex: 3, title: 'E3 (done)', summary: '', estimatedHours: 2, readinessImpact: 10, skillIds: ['s1'], skillNames: ['S1'] },
      { id: 'm1', level: 'MEDIUM', orderIndex: 1, title: 'M1', summary: '', estimatedHours: 8, readinessImpact: 6, skillIds: ['s2'], skillNames: ['S2'] },
    ];

    const missingWeights = new Map([
      ['s1', { weight: 10, name: 'S1' }],
      ['s2', { weight: 8, name: 'S2' }],
    ]);

    const res = selectRoadmapTemplates({
      templates,
      missingOrWeakSkillWeights: missingWeights,
      completedTemplateIds: new Set(['e3']),
      projectsPerLevel: 3,
    });

    // e2 has score (10+8)/5 = 3.6 > e1 (10/10 = 1.0); e3 skipped as completed
    expect(res.selected.map((s) => s.template.id)).toEqual(['e2', 'e1', 'm1']);
    expect(res.shortfalls).toEqual([
      { level: 'EASY', requested: 3, available: 2 },
      { level: 'MEDIUM', requested: 3, available: 1 },
      { level: 'HARD', requested: 3, available: 0 },
    ]);
  });

  it('returns cached roadmap when skillsHash matches READY roadmap', async () => {
    const hash = computeRoadmapSkillsHash({
      roleId: 'r1',
      userSkills: [{ skillId: 's1', confidence: 1 }],
      completedTemplateIds: [],
    });

    vi.mocked(prisma.appConfig.findMany).mockResolvedValue(getAppConfigRows() as never);
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'u1',
      targetRoleId: 'r1',
      userSkills: [{ skillId: 's1', confidence: 1, evidence: [] }],
      userProjects: [],
    } as never);
    vi.mocked(prisma.role.findUnique).mockResolvedValue({
      id: 'r1',
      slug: 'backend',
      name: 'Backend Developer',
      skills: [],
      templates: [],
    } as never);
    vi.mocked(prisma.userRoadmap.findUnique).mockResolvedValue({
      id: 'rm-1',
      status: 'READY',
      skillsHash: hash,
    } as never);

    const out = await generateRoadmapForUser('u1', 'r1');
    expect(out.cached).toBe(true);
    expect(out.createdProjects).toBe(0);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('updates milestone, project progress, ActivityDay, and readiness snapshot', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'u1',
      timezone: 'UTC',
    } as never);
    vi.mocked(prisma.userMilestone.findFirst).mockResolvedValue({
      id: 'um-1',
      status: 'NOT_STARTED',
      userProjectId: 'up-1',
      userProject: { id: 'up-1', startedAt: null, completedAt: null },
    } as never);

    const txMock = {
      userMilestone: {
        update: vi.fn(),
        findMany: vi.fn().mockResolvedValue([
          { status: 'COMPLETED' },
          { status: 'NOT_STARTED' },
        ]),
      },
      userProject: {
        update: vi.fn().mockResolvedValue({ id: 'up-1', progressPct: 50, status: 'IN_PROGRESS' }),
      },
      activityDay: { upsert: vi.fn() },
    };
    vi.mocked(prisma.$transaction).mockImplementation(async (fn: unknown) =>
      (fn as (tx: typeof txMock) => Promise<unknown>)(txMock),
    );
    vi.mocked(computeAndSaveReadiness).mockResolvedValue({} as never);

    const res = await updateManualMilestone({
      userId: 'u1',
      userMilestoneId: 'um-1',
      completed: true,
    });

    expect(txMock.userProject.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ progressPct: 50, status: 'IN_PROGRESS' }),
      }),
    );
    expect(txMock.activityDay.upsert).toHaveBeenCalledTimes(1);
    expect(computeAndSaveReadiness).toHaveBeenCalledWith('u1');
    expect(res.project.progressPct).toBe(50);
  });
});
