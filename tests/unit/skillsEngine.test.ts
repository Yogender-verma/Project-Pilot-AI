import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { normalizeText, tokenizeNormalized } from '@/lib/skills/normalize';
import { buildSkillAliasCatalog, matchSkills, type SkillCatalogEntry } from '@/lib/skills/match';
import { mergeSkills, type ExtractedSkill } from '@/lib/skills/merge';
import { extractManifestTokens } from '@/lib/skills/manifests';
import { extractFromGithub, extractFromLinkedin, extractFromResume } from '@/lib/skills/extractors';
import { rebuildUserSkills, serializeSkillEvidence } from '@/lib/skills/rebuild';
import { prisma } from '@/lib/prisma';
import { invalidateConfigCache } from '@/lib/config';
import { invalidateSkillCatalogCache } from '@/lib/skills/catalog';

vi.mock('@/lib/prisma', () => ({
  prisma: {
    appConfig: { findMany: vi.fn() },
    skill: { findMany: vi.fn() },
    user: { findUnique: vi.fn() },
    userSkill: { deleteMany: vi.fn(), upsert: vi.fn() },
    $transaction: vi.fn(),
  },
}));

const TEST_CATALOG_ENTRIES: SkillCatalogEntry[] = [
  { id: 's-js', slug: 'javascript', name: 'JavaScript', category: 'Languages', aliases: ['js'], contextHints: [] },
  { id: 's-java', slug: 'java', name: 'Java', category: 'Languages', aliases: ['jdk'], contextHints: ['spring', 'maven', 'jvm'] },
  { id: 's-c', slug: 'c', name: 'C', category: 'Languages', aliases: [], contextHints: ['gcc', 'pointers', 'clang'] },
  { id: 's-cpp', slug: 'cpp', name: 'C++', category: 'Languages', aliases: ['c++'], contextHints: [] },
  { id: 's-cs', slug: 'csharp', name: 'C#', category: 'Languages', aliases: ['c#'], contextHints: [] },
  { id: 's-net', slug: 'dotnet', name: '.NET', category: 'Frameworks', aliases: ['.net', 'aspnet'], contextHints: [] },
  { id: 's-node', slug: 'nodejs', name: 'Node.js', category: 'Runtime', aliases: ['node.js', 'node'], contextHints: [] },
  { id: 's-cicd', slug: 'cicd', name: 'CI/CD', category: 'DevOps', aliases: ['ci/cd'], contextHints: [] },
  { id: 's-go', slug: 'go', name: 'Go', category: 'Languages', aliases: ['golang'], contextHints: ['goroutine', 'go.mod', 'gin'] },
  { id: 's-rest', slug: 'rest-api', name: 'REST APIs', category: 'Architecture', aliases: ['rest api', 'restful'], contextHints: [] },
  { id: 's-express', slug: 'express', name: 'Express.js', category: 'Frameworks', aliases: ['express', 'expressjs'], contextHints: ['node.js', 'api', 'middleware'] },
  { id: 's-pg', slug: 'postgresql', name: 'PostgreSQL', category: 'Databases', aliases: ['postgres', 'postgresql'], contextHints: [] },
  { id: 's-docker', slug: 'docker', name: 'Docker', category: 'DevOps', aliases: ['docker', 'docker compose'], contextHints: [] },
];

function getAppConfigRows() {
  const raw = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'data', 'config', 'app-config.json'), 'utf8'),
  ) as Array<{ key: string; value: unknown }>;
  return raw.map((item) => ({ key: item.key, value: item.value }));
}

describe('Phase 2: Skill normalization, extraction, and rebuild', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invalidateConfigCache();
    invalidateSkillCatalogCache();
  });

  it('normalizes special tech tokens like c++, c#, .net, node.js, ci/cd', () => {
    const normalized = normalizeText('  Built C++, C#, .NET, Node.js, and CI/CD pipelines. ');
    expect(normalized).toBe('built c++, c#, .net, node.js, and ci/cd pipelines.');

    const tokens = tokenizeNormalized('Built C++, C#, .NET, Node.js, and CI/CD pipelines.');
    expect(tokens).toEqual(['built', 'c++', 'c#', '.net', 'node.js', 'and', 'ci/cd', 'pipelines']);
  });

  it('respects word boundaries and ambiguous contextHints', () => {
    const catalog = buildSkillAliasCatalog(TEST_CATALOG_ENTRIES);

    // "javascript" must not match "java"; "going" must not match "go"; "c++" must not match "c"
    const res1 = matchSkills('Built javascript services while going to work with C++ and Node.js.', catalog);
    expect(res1.has('s-js')).toBe(true);
    expect(res1.has('s-java')).toBe(false);
    expect(res1.has('s-go')).toBe(false);
    expect(res1.has('s-cpp')).toBe(true);
    expect(res1.has('s-c')).toBe(false);
    expect(res1.has('s-node')).toBe(true);

    // Ambiguous terms match when context hints are present
    const res2 = matchSkills('Built REST API microservices in Go with goroutine and Java Spring.', catalog);
    expect(res2.has('s-go')).toBe(true);
    expect(res2.has('s-java')).toBe(true);
    expect(res2.has('s-rest')).toBe(true);
  });

  it('handles empty and huge inputs cleanly', () => {
    const catalog = buildSkillAliasCatalog(TEST_CATALOG_ENTRIES);
    expect(matchSkills('', catalog).size).toBe(0);

    const huge = ('built rest api with node.js postgres docker ').repeat(2000); // ~16,000 tokens
    const res = matchSkills(huge, catalog);
    expect(res.get('s-node')?.count).toBe(2000);
    expect(res.get('s-node')?.snippets.length).toBeLessThanOrEqual(3);
  });

  it('combines multi-source skills using noisy-or and applies thresholds', () => {
    const lists: ExtractedSkill[][] = [
      [{ skillId: 's-pg', source: 'RESUME', confidence: 0.8, evidence: [{ source: 'RESUME', detail: 'matched in resume' }] }],
      [{ skillId: 's-pg', source: 'GITHUB', confidence: 0.8, evidence: [{ source: 'GITHUB', detail: 'GitHub (2 repos)' }] }],
      [{ skillId: 's-docker', source: 'LINKEDIN', confidence: 0.6, evidence: [{ source: 'LINKEDIN', detail: 'LinkedIn' }] }],
      [{ skillId: 's-go', source: 'LINKEDIN', confidence: 0.2, evidence: [{ source: 'LINKEDIN', detail: 'weak hit' }] }],
    ];

    const weights = { resume: 0.75, github: 0.85, linkedin: 0.7, manual: 1, learned: 0.9 };
    const thresholds = { dropBelow: 0.25, acceptAt: 0.6 };

    const merged = mergeSkills(lists, weights, thresholds);
    const pg = merged.find((m) => m.skillId === 's-pg');
    const docker = merged.find((m) => m.skillId === 's-docker');
    const go = merged.find((m) => m.skillId === 's-go');

    // Noisy-or for pg: 1 - (1 - 0.8*0.75) * (1 - 0.8*0.85) = 1 - 0.4 * 0.32 = 0.872
    expect(pg?.confidence).toBeCloseTo(0.872, 3);
    expect(pg?.needsConfirmation).toBe(false);
    expect(pg?.evidence).toHaveLength(2);

    // Docker: 0.6 * 0.7 = 0.42 -> in [0.25, 0.6) => needsConfirmation = true
    expect(docker?.confidence).toBeCloseTo(0.42, 3);
    expect(docker?.needsConfirmation).toBe(true);

    // Go: 0.2 * 0.7 = 0.14 < 0.25 => dropped
    expect(go).toBeUndefined();
  });

  it('extracts dependency tokens from manifests and skips unowned forks in GitHub extraction', () => {
    const pkgTokens = extractManifestTokens('package.json', JSON.stringify({ dependencies: { express: '^4.18.0', pg: '^8.0.0' } }));
    expect(pkgTokens).toContain('express');
    expect(pkgTokens).toContain('pg');

    expect(extractManifestTokens('requirements.txt', 'fastapi==0.110.0\n# comment\npsycopg2>=2.9')).toEqual(['fastapi', 'psycopg2']);
    expect(extractManifestTokens('go.mod', 'module example.com/app\ngo 1.22\nrequire github.com/gin-gonic/gin v1.9.0')).toContain('gin');

    const catalog = buildSkillAliasCatalog(TEST_CATALOG_ENTRIES);
    const extracted = extractFromGithub({
      catalog,
      config: { recencyHalfLifeDays: 180, minRepoSizeKb: 1 },
      repos: [
        {
          fullName: 'user/api',
          languages: { TypeScript: 5000, JavaScript: 1200 },
          topics: ['rest-api', 'docker'],
          manifests: [{ filename: 'package.json', content: '{"dependencies":{"express":"^4.18.0"}}' }],
          pushedAt: new Date().toISOString(),
          sizeKb: 100,
          isFork: false,
        },
        {
          fullName: 'other/forked-repo',
          languages: { C: 2000 },
          topics: ['gcc'],
          isFork: true,
          hasUserCommits: false,
        },
      ],
    });

    expect(extracted.some((e) => e.skillId === 's-express')).toBe(true);
    expect(extracted.some((e) => e.skillId === 's-docker')).toBe(true);
    expect(extracted.some((e) => e.skillId === 's-c')).toBe(false);
  });

  it('handles subset-of-sources and keeps manually dismissed skills dismissed on rebuild', async () => {
    const catalog = buildSkillAliasCatalog(TEST_CATALOG_ENTRIES);
    const resumeHits = await extractFromResume({
      text: 'Built a Node.js and PostgreSQL service.',
      catalog,
      contextMatchBoost: 0.15,
      useAi: false,
    });
    const linkedinHits = extractFromLinkedin({
      text: 'Docker and CI/CD automation engineer',
      catalog,
      contextMatchBoost: 0.15,
    });
    expect(resumeHits.some((h) => h.skillId === 's-node')).toBe(true);
    expect(linkedinHits.some((h) => h.skillId === 's-docker')).toBe(true);

    vi.mocked(prisma.appConfig.findMany).mockResolvedValue(getAppConfigRows() as never);
    vi.mocked(prisma.skill.findMany).mockResolvedValue(
      TEST_CATALOG_ENTRIES.map((s) => ({ ...s, isActive: true })) as never,
    );
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'u1',
      skills: ['TypeScript'],
      linkedinText: 'Docker and PostgreSQL backend experience',
      resumeProfile: null,
      githubRepoCache: [],
      userSkills: [
        {
          skillId: 's-pg',
          source: 'MANUAL',
          confidence: 0,
          evidence: serializeSkillEvidence([{ source: 'MANUAL', detail: 'dismissed by user' }], {
            dismissed: true,
          }),
        },
      ],
    } as never);

    const txMock = {
      userSkill: {
        deleteMany: vi.fn(),
        upsert: vi.fn(),
      },
    };
    vi.mocked(prisma.$transaction).mockImplementation(async (fn: unknown) => {
      return (fn as (tx: typeof txMock) => Promise<unknown>)(txMock);
    });

    const diff = await rebuildUserSkills('u1', { useAi: false });
    expect(diff.added).toContain('docker');
    expect(diff.added).not.toContain('postgresql'); // dismissed stays dismissed!
    expect(txMock.userSkill.upsert).toHaveBeenCalledTimes(1);
  });
});
