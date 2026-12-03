import { validateDataDirectory } from '../../lib/data/validate';
import {
  createScriptPrismaClient,
  formatScriptDbError,
  loadScriptEnv,
} from '../db/db';

async function main() {
  loadScriptEnv();
  const bundle = validateDataDirectory(process.cwd());
  const totalTemplates = Array.from(bundle.projectsByRole.values()).reduce(
    (sum, p) => sum + p.templates.length,
    0,
  );
  const totalMilestones = Array.from(bundle.projectsByRole.values()).reduce(
    (sum, p) => sum + p.templates.reduce((mSum, t) => mSum + t.milestones.length, 0),
    0,
  );

  let dbConfigCount: number | null = null;
  if (process.env.DATABASE_URL?.trim()) {
    const db = createScriptPrismaClient();
    try {
      dbConfigCount = await db.prisma.appConfig.count();
    } finally {
      await db.disconnect();
    }
  }

  console.log(
    `Data validation passed: ${bundle.configEntries.length} config keys, ${bundle.skills.length} skills, ${bundle.roles.length} roles, ${totalTemplates} project templates, ${totalMilestones} milestones, ${bundle.youtubeLinks.length} youtube links${dbConfigCount !== null ? ` (AppConfig rows in DB: ${dbConfigCount})` : ''}.`,
  );
}

main().catch((err) => {
  console.error('Data validation failed:', formatScriptDbError(err));
  process.exit(1);
});
