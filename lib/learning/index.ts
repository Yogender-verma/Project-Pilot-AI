import 'server-only';
import { prisma } from '@/lib/prisma';
import { getConfig } from '@/lib/config';
import { computeAndSaveReadiness, type FullReadinessAssessment } from '@/lib/readiness';
import { isNoValidDreamRoleError } from '@/lib/readiness/pure';

export interface LearningPathVideo {
  id: string;
  url: string;
  title: string;
  channel: string | null;
  qualityScore: number;
}

export interface LearningPathSkillItem {
  skillId: string;
  slug: string;
  name: string;
  weight: number;
  isCore: boolean;
  gapStatus: 'MISSING' | 'WEAK';
  confidence: number;
  videos: LearningPathVideo[];
  statusMessage: string | null;
  queuedForFetch: boolean;
}

export interface LearningPathResult {
  roleSlug: string;
  roleName: string;
  items: LearningPathSkillItem[];
  noValidDreamRole?: boolean;
}

/**
 * Returns the top N missing/weak skills for the user's target role along with
 * saved YoutubeLink videos ordered by qualityScore desc (zero N+1 queries).
 * Skills with no links show "no videos yet" and are flagged queuedForFetch.
 */
export async function getLearningPathForUser(
  userId: string,
  precomputedAssessment?: FullReadinessAssessment,
): Promise<LearningPathResult> {
  let learningConfig: Awaited<ReturnType<typeof getConfig<'learningPath'>>>;
  let assessment: FullReadinessAssessment;
  try {
    [learningConfig, assessment] = await Promise.all([
      getConfig('learningPath'),
      precomputedAssessment
        ? Promise.resolve(precomputedAssessment)
        : computeAndSaveReadiness(userId, undefined, { skipSnapshotSave: true }),
    ]);
  } catch (err) {
    if (isNoValidDreamRoleError(err)) {
      return {
        roleSlug: '',
        roleName: '',
        items: [],
        noValidDreamRole: true,
      };
    }
    throw err;
  }

  const combinedGaps = [
    ...assessment.gap.missing.map((s) => ({ ...s, gapStatus: 'MISSING' as const })),
    ...assessment.gap.weak.map((s) => ({ ...s, gapStatus: 'WEAK' as const })),
  ].slice(0, learningConfig.topMissingSkills);

  if (combinedGaps.length === 0) {
    return {
      roleSlug: assessment.roleSlug,
      roleName: assessment.roleName,
      items: [],
    };
  }

  const skillIds = combinedGaps.map((g) => g.skillId);
  const links = await prisma.youtubeLink.findMany({
    where: {
      kind: 'SKILL',
      skillId: { in: skillIds },
    },
    orderBy: { qualityScore: 'desc' },
    select: {
      id: true,
      skillId: true,
      url: true,
      title: true,
      channel: true,
      qualityScore: true,
    },
  });

  const videosBySkillId = new Map<string, LearningPathVideo[]>();
  for (const link of links) {
    if (!link.skillId) continue;
    const list = videosBySkillId.get(link.skillId) ?? [];
    if (list.length < learningConfig.videosPerSkill) {
      list.push({
        id: link.id,
        url: link.url,
        title: link.title,
        channel: link.channel,
        qualityScore: link.qualityScore,
      });
      videosBySkillId.set(link.skillId, list);
    }
  }

  const items: LearningPathSkillItem[] = combinedGaps.map((gapItem) => {
    const videos = videosBySkillId.get(gapItem.skillId) ?? [];
    const hasVideos = videos.length > 0;
    return {
      skillId: gapItem.skillId,
      slug: gapItem.slug,
      name: gapItem.name,
      weight: gapItem.weight,
      isCore: gapItem.isCore,
      gapStatus: gapItem.gapStatus,
      confidence: gapItem.confidence,
      videos,
      statusMessage: hasVideos ? null : 'no videos yet',
      queuedForFetch: !hasVideos,
    };
  });

  return {
    roleSlug: assessment.roleSlug,
    roleName: assessment.roleName,
    items,
  };
}
