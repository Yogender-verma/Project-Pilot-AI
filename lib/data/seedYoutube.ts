import type { PrismaClient } from '@prisma/client';
import type { ValidatedYoutubeItem } from './validate';

export interface YoutubeSeedResult {
  inserted: number;
  updated: number;
  skippedManualOrHidden: number;
}

export interface YoutubeSeedDbClient {
  skill: Pick<PrismaClient['skill'], 'findMany'>;
  projectTemplate: Pick<PrismaClient['projectTemplate'], 'findMany'>;
  youtubeLink: Pick<PrismaClient['youtubeLink'], 'findMany' | 'create' | 'update'>;
}

export function buildYoutubeTargetKey(
  kind: 'PROJECT' | 'SKILL',
  targetId: string,
): string {
  return `${kind}:${targetId}`;
}

export function buildYoutubeStableKey(item: ValidatedYoutubeItem): string {
  if (item.kind === 'PROJECT' && item.roleSlug && item.level && item.orderIndex) {
    return `PROJECT:${item.roleSlug}:${item.level.toLowerCase()}:${item.orderIndex}:${item.url}`;
  }
  return `${item.kind}:${item.targetSlug}:${item.url}`;
}

/**
 * Idempotently upserts curated YoutubeLink records from validated JSON files.
 * - Uses deterministic target keys (skill slug or role:level:orderIndex).
 * - Never overwrites targets whose link was manually replaced (custom URL in DB)
 *   and never restores links that were marked hidden or manually trimmed from a target.
 */
export async function seedYoutubeLinks(
  db: YoutubeSeedDbClient,
  items: ValidatedYoutubeItem[],
): Promise<YoutubeSeedResult> {
  if (items.length === 0) {
    return { inserted: 0, updated: 0, skippedManualOrHidden: 0 };
  }

  const [skills, templates, existingLinks] = await Promise.all([
    db.skill.findMany({ select: { id: true, slug: true } }),
    db.projectTemplate.findMany({
      select: {
        id: true,
        level: true,
        orderIndex: true,
        role: { select: { slug: true } },
      },
    }),
    db.youtubeLink.findMany({
      select: {
        id: true,
        kind: true,
        url: true,
        title: true,
        channel: true,
        qualityScore: true,
        skillId: true,
        projectTemplateId: true,
      },
    }),
  ]);

  const skillIdBySlug = new Map(skills.map((s) => [s.slug, s.id]));
  const projectIdByKey = new Map(
    templates.map((t) => [`${t.role.slug}:${t.level.toLowerCase()}:${t.orderIndex}`, t.id]),
  );

  const existingByTarget = new Map<string, typeof existingLinks>();
  for (const row of existingLinks) {
    const targetId = row.kind === 'SKILL' ? row.skillId : row.projectTemplateId;
    if (!targetId) continue;
    const key = buildYoutubeTargetKey(row.kind, targetId);
    const arr = existingByTarget.get(key) ?? [];
    arr.push(row);
    existingByTarget.set(key, arr);
  }

  const itemsByTarget = new Map<
    string,
    { kind: 'PROJECT' | 'SKILL'; targetId: string; entries: ValidatedYoutubeItem[] }
  >();
  let skippedManualOrHidden = 0;

  for (const item of items) {
    if (item.hidden === true) {
      skippedManualOrHidden += 1;
      continue;
    }

    const targetId =
      item.kind === 'SKILL'
        ? skillIdBySlug.get(item.targetSlug)
        : projectIdByKey.get(item.targetSlug) ??
          (item.roleSlug && item.level && item.orderIndex
            ? projectIdByKey.get(
                `${item.roleSlug}:${item.level.toLowerCase()}:${item.orderIndex}`,
              )
            : undefined);

    if (!targetId) continue;
    const key = buildYoutubeTargetKey(item.kind, targetId);
    const group = itemsByTarget.get(key) ?? {
      kind: item.kind,
      targetId,
      entries: [],
    };
    group.entries.push(item);
    itemsByTarget.set(key, group);
  }

  let inserted = 0;
  let updated = 0;

  for (const [targetKey, group] of itemsByTarget.entries()) {
    const existingForTarget = existingByTarget.get(targetKey) ?? [];
    const jsonUrls = new Set(group.entries.map((e) => e.url));

    // If any existing link for this target uses a custom URL outside seed JSON,
    // an operator/script replaced it manually -> preserve untouched.
    const hasManualReplacement = existingForTarget.some((row) => !jsonUrls.has(row.url));
    if (hasManualReplacement) {
      skippedManualOrHidden += group.entries.length;
      continue;
    }

    // If a seeded target already has fewer rows than JSON, some entries were
    // removed/hidden manually -> do not re-insert missing rows.
    const hasManuallyRemovedLinks =
      existingForTarget.length > 0 && existingForTarget.length < group.entries.length;

    const existingByUrl = new Map(existingForTarget.map((row) => [row.url, row]));

    for (const item of group.entries) {
      const existingRow = existingByUrl.get(item.url);
      if (existingRow) {
        const nextChannel = item.channel ?? null;
        if (
          existingRow.title !== item.title ||
          existingRow.channel !== nextChannel ||
          existingRow.qualityScore !== item.qualityScore
        ) {
          await db.youtubeLink.update({
            where: { id: existingRow.id },
            data: {
              title: item.title,
              channel: nextChannel,
              qualityScore: item.qualityScore,
            },
          });
          updated += 1;
        }
      } else if (!hasManuallyRemovedLinks) {
        await db.youtubeLink.create({
          data: {
            kind: group.kind,
            ...(group.kind === 'SKILL'
              ? { skillId: group.targetId }
              : { projectTemplateId: group.targetId }),
            url: item.url,
            title: item.title,
            channel: item.channel ?? null,
            qualityScore: item.qualityScore,
          },
        });
        inserted += 1;
      } else {
        skippedManualOrHidden += 1;
      }
    }
  }

  return { inserted, updated, skippedManualOrHidden };
}
