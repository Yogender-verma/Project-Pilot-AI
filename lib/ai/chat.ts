import 'server-only';
import { prisma } from '@/lib/prisma';
import { getAllConfig } from '@/lib/config';
import { computeAndSaveReadiness } from '@/lib/readiness';

export interface ChatMessageInput {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

export interface DbMentorContext {
  targetRole: string;
  readiness: {
    total: number;
    skillsScore: number;
    projectsScore: number;
    consistencyScore: number;
  };
  topSkillGaps: string[];
  activeProject: {
    title: string;
    progressPct: number;
    nextMilestoneTitle: string | null;
  } | null;
}

/**
 * Estimates tokens conservatively (~4 chars per token) and keeps the most recent
 * conversation messages fitting within maxMessages and maxTokens.
 */
export function truncateChatHistory(
  messages: ChatMessageInput[],
  maxMessages: number,
  maxTokens: number,
): ChatMessageInput[] {
  if (messages.length === 0) return [];

  const sliced = messages.slice(-maxMessages);
  const kept: ChatMessageInput[] = [];
  let usedTokens = 0;

  for (let i = sliced.length - 1; i >= 0; i--) {
    const msg = sliced[i];
    const estTokens = Math.max(1, Math.ceil(msg.content.length / 4));
    if (kept.length > 0 && usedTokens + estTokens > maxTokens) {
      break;
    }
    if (kept.length === 0 && estTokens > maxTokens) {
      const maxChars = Math.max(16, maxTokens * 4);
      kept.unshift({
        role: msg.role,
        content: msg.content.slice(-maxChars),
      });
      usedTokens += maxTokens;
      break;
    }
    kept.unshift(msg);
    usedTokens += estTokens;
  }

  return kept;
}

/**
 * Assembles mentor chat context strictly from the database for userId
 * (never trusts client-supplied context).
 */
export async function buildDbMentorContext(userId: string): Promise<DbMentorContext> {
  const [config, assessment, inProgressProject] = await Promise.all([
    getAllConfig(),
    computeAndSaveReadiness(userId).catch(() => null),
    prisma.userProject.findFirst({
      where: { userId, status: 'IN_PROGRESS' },
      orderBy: [{ rank: 'asc' }, { startedAt: 'desc' }],
      select: {
        progressPct: true,
        template: { select: { title: true } },
        milestones: {
          where: { status: { not: 'COMPLETED' } },
          orderBy: { milestoneTemplate: { orderIndex: 'asc' } },
          take: 1,
          select: {
            milestoneTemplate: { select: { title: true } },
          },
        },
      },
    }),
  ]);

  const topGaps = assessment
    ? [...assessment.gap.missing, ...assessment.gap.weak]
        .slice(0, config.learningPath.topMissingSkills)
        .map((g) => g.name)
    : [];

  return {
    targetRole: assessment?.roleName || 'Unselected Role',
    readiness: assessment?.readiness ?? {
      total: 0,
      skillsScore: 0,
      projectsScore: 0,
      consistencyScore: 0,
    },
    topSkillGaps: topGaps,
    activeProject: inProgressProject
      ? {
          title: inProgressProject.template.title,
          progressPct: inProgressProject.progressPct,
          nextMilestoneTitle: inProgressProject.milestones[0]?.milestoneTemplate.title ?? null,
        }
      : null,
  };
}

export function buildGroundedMentorPrompt(ctx: DbMentorContext): string {
  const projectLine = ctx.activeProject
    ? `- Active Project: ${ctx.activeProject.title} (${ctx.activeProject.progressPct}% complete)${ctx.activeProject.nextMilestoneTitle ? `; Next Milestone: ${ctx.activeProject.nextMilestoneTitle}` : ''}`
    : '- Active Project: None started yet';

  return `You are an experienced technical career mentor for Project Pilot.
Give concise, practical, step-by-step engineering guidance grounded strictly in the student's live profile below.

Student DB Profile:
- Target Role: ${ctx.targetRole}
- Readiness Breakdown: ${ctx.readiness.total}% overall (Skills ${ctx.readiness.skillsScore}%, Projects ${ctx.readiness.projectsScore}%, Consistency ${ctx.readiness.consistencyScore}%)
- Top Skill Gaps: ${ctx.topSkillGaps.join(', ') || 'None detected'}
${projectLine}

Formatting rules:
- Answer in clean GitHub-Flavored Markdown with short, readable paragraphs.
- Use concise headings (## or ###) and numbered/bulleted lists where helpful.
- Use fenced code blocks with language tags (for example \`\`\`ts or \`\`\`bash) for multi-line code or commands, and inline backticks for identifiers.
- Use **bold** sparingly for short key phrases or labels only — NEVER wrap entire sentences or paragraphs in asterisks (* or **).`;
}
