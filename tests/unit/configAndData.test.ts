import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getConfig, getAllConfig, invalidateConfigCache } from '@/lib/config';
import { validateDataDirectory } from '@/lib/data/validate';
import { prisma } from '@/lib/prisma';

vi.mock('@/lib/prisma', () => ({
  prisma: {
    appConfig: {
      findMany: vi.fn(),
    },
  },
}));

function buildValidConfigRows() {
  const raw = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'data', 'config', 'app-config.json'), 'utf8'),
  ) as Array<{ key: string; value: unknown }>;
  return raw.map((item) => ({ key: item.key, value: item.value }));
}

describe('Phase 1: Config loader and data validation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invalidateConfigCache();
  });

  afterEach(() => {
    invalidateConfigCache();
  });

  it('loads and caches AppConfig with Zod validation', async () => {
    vi.mocked(prisma.appConfig.findMany).mockResolvedValue(buildValidConfigRows() as never);

    const weights = await getConfig('scoreWeights');
    const all = await getAllConfig();

    expect(weights.skills + weights.projects + weights.consistency).toBe(100);
    expect(all.roadmap.projectsPerLevel).toBe(3);
    expect(prisma.appConfig.findMany).toHaveBeenCalledTimes(1);
  });

  it('throws a clear error if a required AppConfig key is missing', async () => {
    const incomplete = buildValidConfigRows().filter((r) => r.key !== 'scoreWeights');
    vi.mocked(prisma.appConfig.findMany).mockResolvedValue(incomplete as never);

    await expect(getConfig('scoreWeights')).rejects.toThrow(
      'Missing required AppConfig key "scoreWeights"',
    );
  });

  it('rejects score weights that do not sum to 100', async () => {
    const bad = buildValidConfigRows().map((r) =>
      r.key === 'scoreWeights'
        ? { ...r, value: { skills: 50, projects: 40, consistency: 20, coreSkillMultiplier: 1.5 } }
        : r,
    );
    vi.mocked(prisma.appConfig.findMany).mockResolvedValue(bad as never);

    await expect(getAllConfig()).rejects.toThrow('scoreWeights');
  });

  it('validates the repository data/ directory successfully', () => {
    const bundle = validateDataDirectory(process.cwd());
    expect(bundle.configEntries.length).toBeGreaterThanOrEqual(11);
    expect(bundle.skills.length).toBeGreaterThan(0);
    expect(bundle.roles.length).toBeGreaterThan(0);
  });

  it('fails loudly when duplicate aliases exist across skills', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-data-test-'));
    try {
      fs.cpSync(path.join(process.cwd(), 'data'), path.join(tmp, 'data'), { recursive: true });
      const skillFiles = fs
        .readdirSync(path.join(tmp, 'data', 'skills'))
        .filter((f) => f.endsWith('.json'));
      const skillsPath = path.join(tmp, 'data', 'skills', skillFiles[0]);
      const skills = JSON.parse(fs.readFileSync(skillsPath, 'utf8'));
      skills[1].aliases.push(skills[0].aliases[0]);
      fs.writeFileSync(skillsPath, JSON.stringify(skills));

      expect(() => validateDataDirectory(tmp)).toThrow(/Duplicate alias/i);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('detects duplicate slugs and aliases across separate skill files', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-data-cross-'));
    try {
      fs.cpSync(path.join(process.cwd(), 'data'), path.join(tmp, 'data'), { recursive: true });
      const firstFile = fs
        .readdirSync(path.join(tmp, 'data', 'skills'))
        .find((f) => f.endsWith('.json'))!;
      const firstSkills = JSON.parse(
        fs.readFileSync(path.join(tmp, 'data', 'skills', firstFile), 'utf8'),
      );

      // Duplicate slug across files
      const dupSlugPath = path.join(tmp, 'data', 'skills', 'zzz-extra.json');
      fs.writeFileSync(
        dupSlugPath,
        JSON.stringify([
          {
            slug: firstSkills[0].slug,
            name: 'Duplicate Skill Name',
            category: 'other',
            aliases: ['unique-alias-xyz'],
            contextHints: [],
          },
        ]),
      );
      expect(() => validateDataDirectory(tmp)).toThrow(/Duplicate skill slug/i);

      // Duplicate alias across files
      fs.writeFileSync(
        dupSlugPath,
        JSON.stringify([
          {
            slug: 'brand-new-unique-skill',
            name: 'Brand New Skill',
            category: 'other',
            aliases: [firstSkills[0].aliases[0]],
            contextHints: [],
          },
        ]),
      );
      expect(() => validateDataDirectory(tmp)).toThrow(/Duplicate alias/i);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('fails loudly when a role does not have the configured number of projects per level', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-data-test-'));
    try {
      fs.cpSync(path.join(process.cwd(), 'data'), path.join(tmp, 'data'), { recursive: true });
      const projPath = path.join(tmp, 'data', 'projects', 'backend.json');
      const projData = JSON.parse(fs.readFileSync(projPath, 'utf8'));
      projData.templates = projData.templates.slice(0, -1);
      fs.writeFileSync(projPath, JSON.stringify(projData));

      expect(() => validateDataDirectory(tmp)).toThrow(/expected 3/i);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('catches broken cross-file skillSlug references in roles and projects', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-data-ref-'));
    try {
      fs.cpSync(path.join(process.cwd(), 'data'), path.join(tmp, 'data'), { recursive: true });
      const rolePath = path.join(tmp, 'data', 'roles', 'fullstack.json');
      const roleData = JSON.parse(fs.readFileSync(rolePath, 'utf8'));
      roleData.skills.push({ skillSlug: 'missing-cross-file-skill', weight: 5, isCore: false });
      fs.writeFileSync(rolePath, JSON.stringify(roleData));

      expect(() => validateDataDirectory(tmp)).toThrow(/unknown skillSlug "missing-cross-file-skill"/i);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
