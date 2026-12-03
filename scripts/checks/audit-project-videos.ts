import {
  createScriptPrismaClient,
  formatScriptDbError,
  loadScriptEnv,
} from '../db/db';

async function main() {
  loadScriptEnv();
  const db = createScriptPrismaClient();

  try {
    const { auditAndVerifyProjectVideos } = await import('../../lib/youtube/fetch');
    const report = await auditAndVerifyProjectVideos({
      prismaClient: db.prisma,
    });

    console.log(
      `Project video audit complete across ${report.totalTemplates} templates: verified=${report.verifiedCount}, replaced=${report.replacedCount}, noVideo=${report.noVideoCount}, needsReview=${report.needsReviewCount}, quotaUnitsUsed=${report.unitsUsed}, stoppedByQuota=${report.stoppedByQuota}`,
    );

    const flagged = report.entries.filter(
      (e) => e.status === 'needs_review' || e.status === 'no_video',
    );
    if (flagged.length > 0) {
      console.log('\nNeeds review / no video yet:');
      for (const e of flagged) {
        console.log(
          `- [${e.roleSlug}/${e.level}] ${e.title}: ${e.status.toUpperCase()} (${e.note})${e.videoUrl ? ` -> ${e.videoUrl}` : ''}`,
        );
      }
    } else {
      console.log('All 36 project templates have a high-scoring verified video.');
    }
  } finally {
    await db.disconnect();
  }
}

main().catch((err) => {
  console.error('Project video audit failed:', formatScriptDbError(err));
  process.exit(1);
});
