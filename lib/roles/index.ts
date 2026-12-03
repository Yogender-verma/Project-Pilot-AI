import 'server-only';
import { prisma } from '@/lib/prisma';
import { getConfig } from '@/lib/config';
import { withCatalogCache } from '@/lib/cache/catalogCache';

export async function listActiveRoles() {
  const cacheConfig = await getConfig('cache');
  return withCatalogCache(
    ['catalog', 'active-roles'],
    ['roles-catalog'],
    cacheConfig.catalogRevalidateSeconds,
    () =>
      prisma.role.findMany({
        where: { isActive: true },
        select: {
          id: true,
          slug: true,
          name: true,
          description: true,
          _count: {
            select: {
              skills: true,
              templates: true,
            },
          },
        },
        orderBy: { name: 'asc' },
      }),
  );
}

export async function resolveRoleBySlugOrId(slugOrId: string) {
  const clean = slugOrId.trim();
  if (!clean) return null;

  const cacheConfig = await getConfig('cache');
  return withCatalogCache(
    ['catalog', 'role', clean.toLowerCase()],
    ['roles-catalog'],
    cacheConfig.catalogRevalidateSeconds,
    () =>
      prisma.role.findFirst({
        where: {
          isActive: true,
          OR: [{ id: clean }, { slug: clean.toLowerCase() }],
        },
        select: {
          id: true,
          slug: true,
          name: true,
          description: true,
        },
      }),
  );
}
