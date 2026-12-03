import 'server-only';
import { prisma } from '@/lib/prisma';
import { getConfig } from '@/lib/config';
import { withCatalogCache } from '@/lib/cache/catalogCache';
import {
  buildSkillAliasCatalog,
  type SkillAliasCatalog,
  type SkillCatalogEntry,
} from './match';

export interface ActiveSkillCatalogRow {
  id: string;
  slug: string;
  name: string;
  category: string | null;
  aliases: string[];
}

export async function listActiveSkillCatalogRows(): Promise<ActiveSkillCatalogRow[]> {
  const cacheConfig = await getConfig('cache');
  return withCatalogCache(
    ['catalog', 'active-skills-list'],
    ['skills-catalog'],
    cacheConfig.catalogRevalidateSeconds,
    () =>
      prisma.skill.findMany({
        where: { isActive: true },
        orderBy: [{ category: 'asc' }, { name: 'asc' }],
        select: {
          id: true,
          slug: true,
          name: true,
          category: true,
          aliases: true,
        },
      }),
  );
}

export interface GroupedSkillItem {
  id: string;
  slug: string;
  name: string;
  category: string;
}

export function groupActiveSkillCatalog(
  rows: ActiveSkillCatalogRow[],
  searchQuery?: string,
): {
  skills: GroupedSkillItem[];
  groups: Array<{ category: string; skills: GroupedSkillItem[] }>;
} {
  const query = searchQuery?.trim().toLowerCase() ?? '';
  const filtered = query
    ? rows.filter(
        (s) =>
          s.name.toLowerCase().includes(query) ||
          s.slug.toLowerCase().includes(query) ||
          s.aliases.some((a) => a.toLowerCase().includes(query)),
      )
    : rows;

  const groupedMap = new Map<string, GroupedSkillItem[]>();
  const flatSkills: GroupedSkillItem[] = filtered.map((s) => {
    const category = s.category || 'general';
    const item: GroupedSkillItem = { id: s.id, slug: s.slug, name: s.name, category };
    const bucket = groupedMap.get(category) ?? [];
    bucket.push(item);
    groupedMap.set(category, bucket);
    return item;
  });

  return {
    skills: flatSkills,
    groups: Array.from(groupedMap.entries()).map(([category, skills]) => ({
      category,
      skills,
    })),
  };
}

interface CachedCatalog {
  catalog: SkillAliasCatalog;
  expiresAt: number;
}

let cachedCatalog: CachedCatalog | null = null;
let inFlightCatalog: Promise<SkillAliasCatalog> | null = null;

export function invalidateSkillCatalogCache(): void {
  cachedCatalog = null;
  inFlightCatalog = null;
}

export async function getSkillAliasCatalog(): Promise<SkillAliasCatalog> {
  const now = Date.now();
  if (cachedCatalog && now < cachedCatalog.expiresAt) {
    return cachedCatalog.catalog;
  }

  if (!inFlightCatalog) {
    inFlightCatalog = (async () => {
      try {
        const [cacheConfig, skills] = await Promise.all([
          getConfig('cache'),
          prisma.skill.findMany({
            where: { isActive: true },
            select: {
              id: true,
              slug: true,
              name: true,
              category: true,
              aliases: true,
              contextHints: true,
            },
          }),
        ]);

        const entries: SkillCatalogEntry[] = skills.map((s) => ({
          id: s.id,
          slug: s.slug,
          name: s.name,
          category: s.category,
          aliases: s.aliases,
          contextHints: s.contextHints,
        }));

        const catalog = buildSkillAliasCatalog(entries);
        cachedCatalog = {
          catalog,
          expiresAt: Date.now() + cacheConfig.skillAliasTtlMs,
        };
        return catalog;
      } finally {
        inFlightCatalog = null;
      }
    })();
  }

  return inFlightCatalog;
}
