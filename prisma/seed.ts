import { Prisma } from '@prisma/client';
import { validateDataDirectory } from '../lib/data/validate';
import { seedYoutubeLinks } from '../lib/data/seedYoutube';
import {
  createScriptPrismaClient,
  formatScriptDbError,
  loadScriptEnv,
} from '../scripts/db/db';

async function main() {
  loadScriptEnv();
  const bundle = validateDataDirectory(process.cwd());
  const db = createScriptPrismaClient();
  const { prisma } = db;

  try {
    // 1. Seed AppConfig inside one transaction
    await prisma.$transaction(async (tx) => {
      for (const cfg of bundle.configEntries) {
        await tx.appConfig.upsert({
          where: { key: cfg.key },
          update: {
            value: cfg.value as Prisma.InputJsonValue,
            description: cfg.description ?? null,
          },
          create: {
            key: cfg.key,
            value: cfg.value as Prisma.InputJsonValue,
            description: cfg.description ?? null,
          },
        });
      }
    }, { maxWait: 10000, timeout: 60000 });

    // 2. Seed Skill catalog and build slug -> id lookup
    const skillIdBySlug = new Map<string, string>();
    await prisma.$transaction(async (tx) => {
      for (const s of bundle.skills) {
        const saved = await tx.skill.upsert({
          where: { slug: s.slug },
          update: {
            name: s.name,
            category: s.category,
            aliases: s.aliases,
            contextHints: s.contextHints,
            resources: s.resources as unknown as Prisma.InputJsonValue,
            isActive: s.isActive,
          },
          create: {
            slug: s.slug,
            name: s.name,
            category: s.category,
            aliases: s.aliases,
            contextHints: s.contextHints,
            resources: s.resources as unknown as Prisma.InputJsonValue,
            isActive: s.isActive,
          },
          select: { id: true, slug: true },
        });
        skillIdBySlug.set(saved.slug, saved.id);
      }
    }, { maxWait: 10000, timeout: 60000 });

    // 3. Seed each Role + RoleSkill + ProjectTemplate + ProjectTemplateSkill + MilestoneTemplate in one transaction per role
    for (const roleData of bundle.roles) {
      const projectsFile = bundle.projectsByRole.get(roleData.slug);
      if (!projectsFile) {
        throw new Error(`Missing projects file for role "${roleData.slug}"`);
      }

      await prisma.$transaction(async (tx) => {
        const role = await tx.role.upsert({
          where: { slug: roleData.slug },
          update: {
            name: roleData.name,
            description: roleData.description ?? null,
            isActive: roleData.isActive,
          },
          create: {
            slug: roleData.slug,
            name: roleData.name,
            description: roleData.description ?? null,
            isActive: roleData.isActive,
          },
          select: { id: true },
        });

        const desiredSkillIds = roleData.skills.map((rs) => {
          const skillId = skillIdBySlug.get(rs.skillSlug);
          if (!skillId) throw new Error(`Unknown skillSlug "${rs.skillSlug}"`);
          return { ...rs, skillId };
        });

        await tx.roleSkill.deleteMany({
          where: {
            roleId: role.id,
            skillId: { notIn: desiredSkillIds.map((s) => s.skillId) },
          },
        });

        for (const rs of desiredSkillIds) {
          await tx.roleSkill.upsert({
            where: {
              roleId_skillId: {
                roleId: role.id,
                skillId: rs.skillId,
              },
            },
            update: {
              weight: rs.weight,
              isCore: rs.isCore,
            },
            create: {
              roleId: role.id,
              skillId: rs.skillId,
              weight: rs.weight,
              isCore: rs.isCore,
            },
          });
        }

        const keepTemplateIds: string[] = [];
        for (const tpl of projectsFile.templates) {
          const projectTemplate = await tx.projectTemplate.upsert({
            where: {
              roleId_level_orderIndex: {
                roleId: role.id,
                level: tpl.level,
                orderIndex: tpl.orderIndex,
              },
            },
            update: {
              title: tpl.title,
              summary: tpl.summary,
              guide: tpl.guide,
              theory: (tpl.theory ?? Prisma.JsonNull) as unknown as Prisma.InputJsonValue,
              estimatedHours: tpl.estimatedHours ?? null,
              readinessImpact: tpl.readinessImpact,
            },
            create: {
              roleId: role.id,
              level: tpl.level,
              orderIndex: tpl.orderIndex,
              title: tpl.title,
              summary: tpl.summary,
              guide: tpl.guide,
              theory: (tpl.theory ?? Prisma.JsonNull) as unknown as Prisma.InputJsonValue,
              estimatedHours: tpl.estimatedHours ?? null,
              readinessImpact: tpl.readinessImpact,
            },
            select: { id: true },
          });
          keepTemplateIds.push(projectTemplate.id);

          const tplSkillIds = tpl.skillSlugs.map((slug) => {
            const id = skillIdBySlug.get(slug);
            if (!id) throw new Error(`Unknown skillSlug "${slug}" in template "${tpl.title}"`);
            return id;
          });

          await tx.projectTemplateSkill.deleteMany({
            where: {
              projectTemplateId: projectTemplate.id,
              skillId: { notIn: tplSkillIds },
            },
          });

          await tx.projectTemplateSkill.createMany({
            data: tplSkillIds.map((skillId) => ({
              projectTemplateId: projectTemplate.id,
              skillId,
            })),
            skipDuplicates: true,
          });

          const deletedMs = await tx.milestoneTemplate.deleteMany({
            where: {
              projectTemplateId: projectTemplate.id,
              orderIndex: { notIn: tpl.milestones.map((m) => m.orderIndex) },
            },
          });

          if (deletedMs.count > 0) {
            const affectedProjects = await tx.userProject.findMany({
              where: { templateId: projectTemplate.id },
              select: {
                id: true,
                milestones: { select: { status: true } },
              },
            });
            for (const up of affectedProjects) {
              const total = up.milestones.length;
              const completed = up.milestones.filter((m) => m.status === 'COMPLETED').length;
              const progressPct = total > 0 ? Math.round((completed / total) * 100) : 0;
              const nextStatus =
                total > 0 && completed === total
                  ? 'COMPLETED'
                  : completed > 0
                    ? 'IN_PROGRESS'
                    : 'NOT_STARTED';
              await tx.userProject.update({
                where: { id: up.id },
                data: { progressPct, status: nextStatus },
              });
            }
          }

          for (const ms of tpl.milestones) {
            await tx.milestoneTemplate.upsert({
              where: {
                projectTemplateId_orderIndex: {
                  projectTemplateId: projectTemplate.id,
                  orderIndex: ms.orderIndex,
                },
              },
              update: {
                title: ms.title,
                commitMessage: ms.commitMessage ?? null,
                description: ms.description ?? null,
                expectedOutcome: ms.expectedOutcome ?? null,
                detectionHint: ms.detectionHint ?? null,
              },
              create: {
                projectTemplateId: projectTemplate.id,
                orderIndex: ms.orderIndex,
                title: ms.title,
                commitMessage: ms.commitMessage ?? null,
                description: ms.description ?? null,
                expectedOutcome: ms.expectedOutcome ?? null,
                detectionHint: ms.detectionHint ?? null,
              },
            });
          }
        }

        await tx.projectTemplate.deleteMany({
          where: {
            roleId: role.id,
            id: { notIn: keepTemplateIds },
          },
        });
      }, { maxWait: 10000, timeout: 60000 });
    }

    // Remove obsolete example skills that are no longer referenced anywhere
    const desiredSkillSlugs = bundle.skills.map((s) => s.slug);
    await prisma.skill.deleteMany({
      where: {
        slug: { notIn: desiredSkillSlugs },
        users: { none: {} },
        roles: { none: {} },
        templates: { none: {} },
        links: { none: {} },
      },
    });
    await prisma.skill.updateMany({
      where: { slug: { notIn: desiredSkillSlugs } },
      data: { isActive: false },
    });

    const ytSeed = await seedYoutubeLinks(prisma, bundle.youtubeLinks);

    const [dbSkills, dbRoles, dbTemplates, dbMilestones, dbYoutubeLinks] = await Promise.all([
      prisma.skill.count(),
      prisma.role.count(),
      prisma.projectTemplate.count(),
      prisma.milestoneTemplate.count(),
      prisma.youtubeLink.count(),
    ]);

    console.log(
      `Seeded ${bundle.configEntries.length} AppConfig keys, ${bundle.skills.length} skills, ${bundle.roles.length} roles, ${ytSeed.inserted} new / ${ytSeed.updated} updated youtube links (${ytSeed.skippedManualOrHidden} skipped). DB totals: ${dbSkills} skills, ${dbRoles} roles, ${dbTemplates} templates, ${dbMilestones} milestones, ${dbYoutubeLinks} youtube links.`,
    );
  } finally {
    await db.disconnect();
  }
}

main().catch((err) => {
  console.error('Seed failed:', formatScriptDbError(err));
  process.exit(1);
});
