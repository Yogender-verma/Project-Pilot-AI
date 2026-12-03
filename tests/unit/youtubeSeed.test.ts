import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateDataDirectory } from '@/lib/data/validate';
import { seedYoutubeLinks, type YoutubeSeedDbClient } from '@/lib/data/seedYoutube';

interface StoredLinkRow {
  id: string;
  kind: 'PROJECT' | 'SKILL';
  url: string;
  title: string;
  channel: string | null;
  qualityScore: number;
  skillId: string | null;
  projectTemplateId: string | null;
}

function createInMemoryYoutubeDb(initialRows: StoredLinkRow[] = []): YoutubeSeedDbClient & {
  rows: StoredLinkRow[];
} {
  let seq = 1;
  const rows: StoredLinkRow[] = initialRows.map((r) => ({ ...r }));

  return {
    rows,
    skill: {
      findMany: vi.fn(async () => [
        { id: 'sk-react', slug: 'react' },
        { id: 'sk-node', slug: 'node-js' },
      ]) as never,
    },
    projectTemplate: {
      findMany: vi.fn(async () => [
        { id: 'pt-be-easy-1', level: 'EASY', orderIndex: 1, role: { slug: 'backend' } },
      ]) as never,
    },
    youtubeLink: {
      findMany: vi.fn(async () => rows.map((r) => ({ ...r }))) as never,
      create: vi.fn(async ({ data }: { data: Omit<StoredLinkRow, 'id'> }) => {
        const next: StoredLinkRow = {
          id: `yt-${seq++}`,
          kind: data.kind,
          url: data.url,
          title: data.title,
          channel: data.channel ?? null,
          qualityScore: data.qualityScore ?? 0,
          skillId: data.skillId ?? null,
          projectTemplateId: data.projectTemplateId ?? null,
        };
        rows.push(next);
        return next;
      }) as never,
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Partial<StoredLinkRow> }) => {
        const idx = rows.findIndex((r) => r.id === where.id);
        if (idx === -1) throw new Error('Row not found');
        rows[idx] = { ...rows[idx], ...data };
        return rows[idx];
      }) as never,
    },
  };
}

describe('Item 4: Curated data/youtube/links.json validation & idempotent seed', () => {
  it('validates exported data/youtube/links.json and rejects invalid or duplicate entries', () => {
    const bundle = validateDataDirectory(process.cwd());
    expect(bundle.youtubeLinks.length).toBe(169);
    expect(bundle.youtubeLinks.filter((l) => l.kind === 'PROJECT')).toHaveLength(33);
    expect(bundle.youtubeLinks.filter((l) => l.kind === 'SKILL')).toHaveLength(136);

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-yt-val-'));
    try {
      fs.cpSync(path.join(process.cwd(), 'data'), path.join(tmp, 'data'), { recursive: true });
      const linksPath = path.join(tmp, 'data', 'youtube', 'links.json');
      const items = JSON.parse(fs.readFileSync(linksPath, 'utf8'));
      items.push({
        kind: 'SKILL',
        targetSlug: 'nonexistent-skill-slug',
        url: 'https://www.youtube.com/watch?v=abc123',
        title: 'Bad link',
        qualityScore: 5,
      });
      fs.writeFileSync(linksPath, JSON.stringify(items));

      expect(() => validateDataDirectory(tmp)).toThrow(/unknown skill/i);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('seeds a fresh DB without YouTube API, is idempotent, and preserves manually replaced or hidden links', async () => {
    const items = [
      {
        kind: 'SKILL' as const,
        targetSlug: 'react',
        url: 'https://www.youtube.com/watch?v=react-1',
        title: 'React Basics',
        channel: 'ChA',
        qualityScore: 10,
      },
      {
        kind: 'SKILL' as const,
        targetSlug: 'react',
        url: 'https://www.youtube.com/watch?v=react-2',
        title: 'React Hooks',
        channel: 'ChB',
        qualityScore: 9,
      },
      {
        kind: 'SKILL' as const,
        targetSlug: 'node-js',
        url: 'https://www.youtube.com/watch?v=node-hidden',
        title: 'Hidden Node Video',
        channel: 'ChC',
        qualityScore: 5,
        hidden: true,
      },
      {
        kind: 'PROJECT' as const,
        targetSlug: 'backend:easy:1',
        roleSlug: 'backend',
        level: 'EASY' as const,
        orderIndex: 1,
        url: 'https://www.youtube.com/watch?v=proj-1',
        title: 'Project Tutorial',
        channel: 'Fireship',
        qualityScore: 17.5,
      },
    ];

    // 1. Fresh DB gets all non-hidden links (3 inserted, 1 hidden skipped)
    const db = createInMemoryYoutubeDb();
    const first = await seedYoutubeLinks(db, items);
    expect(first).toEqual({ inserted: 3, updated: 0, skippedManualOrHidden: 1 });
    expect(db.rows).toHaveLength(3);

    // 2. Idempotent re-run inserts/updates nothing
    const second = await seedYoutubeLinks(db, items);
    expect(second).toEqual({ inserted: 0, updated: 0, skippedManualOrHidden: 1 });
    expect(db.rows).toHaveLength(3);

    // 3. Manually replace Project video URL and delete/hide 1 of 2 React links
    const projRow = db.rows.find((r) => r.projectTemplateId === 'pt-be-easy-1')!;
    projRow.url = 'https://www.youtube.com/watch?v=manual-override';
    projRow.title = 'Custom Mentor Pick';

    const react2Idx = db.rows.findIndex((r) => r.url === 'https://www.youtube.com/watch?v=react-2');
    db.rows.splice(react2Idx, 1);

    const third = await seedYoutubeLinks(db, items);
    expect(third.inserted).toBe(0);
    // Manual project replacement stays intact and React's hidden 2nd video is not restored
    expect(db.rows.find((r) => r.projectTemplateId === 'pt-be-easy-1')?.url).toBe(
      'https://www.youtube.com/watch?v=manual-override',
    );
    expect(db.rows.filter((r) => r.skillId === 'sk-react')).toHaveLength(1);
    expect(db.rows.filter((r) => r.skillId === 'sk-node')).toHaveLength(0);
  });
});
