import {
  createScriptPrismaClient,
  formatScriptDbError,
  loadScriptEnv,
} from '../db/db';

async function main() {
  loadScriptEnv();
  const db = createScriptPrismaClient();

  try {
    const { fetchYoutubeLinksForUnlinkedTargets } = await import('../../lib/youtube/fetch');
    const summary = await fetchYoutubeLinksForUnlinkedTargets({
      prismaClient: db.prisma,
    });

    const [unlinkedSkills, unlinkedProjects] = await Promise.all([
      db.prisma.skill.findMany({
        where: { isActive: true, links: { none: {} } },
        select: { slug: true, name: true },
        orderBy: { slug: 'asc' },
      }),
      db.prisma.projectTemplate.findMany({
        where: { links: { none: {} } },
        select: {
          title: true,
          level: true,
          role: { select: { slug: true } },
        },
        orderBy: [{ roleId: 'asc' }, { orderIndex: 'asc' }],
      }),
    ]);

    console.log(
      `YouTube fetch complete: inserted=${summary.inserted}, unitsUsed=${summary.unitsUsed}, stoppedByQuota=${summary.stoppedByQuota}, skillsProcessed=${summary.skillsProcessed}, projectsProcessed=${summary.projectsProcessed}.`,
    );
    console.log(
      `Remaining unlinked active skills (${unlinkedSkills.length}): ${
        unlinkedSkills.length > 0
          ? unlinkedSkills.map((s) => `${s.slug} (${s.name})`).join(', ')
          : 'none'
      }`,
    );
    console.log(
      `Remaining unlinked project templates (${unlinkedProjects.length}): ${
        unlinkedProjects.length > 0
          ? unlinkedProjects
              .map((p) => `[${p.role.slug}/${p.level}] ${p.title}`)
              .join(', ')
          : 'none'
      }`,
    );
  } finally {
    await db.disconnect();
  }
}

main().catch((err) => {
  console.error('YouTube fetch failed:', formatScriptDbError(err));
  process.exit(1);
});
