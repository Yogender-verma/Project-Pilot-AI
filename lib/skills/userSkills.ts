import 'server-only';
import { prisma } from '@/lib/prisma';
import { formatEvidenceSummary, parseStoredEvidence } from '@/lib/skills/rebuild';

export interface FormattedUserSkillItem {
  skillId: string;
  slug: string;
  name: string;
  category: string;
  source: string;
  confidence: number;
  needsConfirmation: boolean;
  dismissed: boolean;
  evidence: ReturnType<typeof parseStoredEvidence>['items'];
  evidenceSummary: string;
}

export async function listFormattedUserSkills(userId: string): Promise<FormattedUserSkillItem[]> {
  const rows = await prisma.userSkill.findMany({
    where: { userId },
    take: 250,
    include: {
      skill: {
        select: {
          id: true,
          slug: true,
          name: true,
          category: true,
        },
      },
    },
    orderBy: [{ confidence: 'desc' }, { addedAt: 'desc' }],
  });

  return rows
    .filter((row) => Boolean(row.skill))
    .map((row) => {
      const meta = parseStoredEvidence(row.evidence);
      return {
        skillId: row.skillId,
        slug: row.skill.slug,
        name: row.skill.name,
        category: row.skill.category ?? 'Core',
        source: row.source,
        confidence: row.confidence,
        needsConfirmation: meta.needsConfirmation ?? false,
        dismissed: meta.dismissed ?? false,
        evidence: meta.items,
        evidenceSummary: formatEvidenceSummary(meta.items),
      };
    })
    .filter((s) => !s.dismissed);
}
