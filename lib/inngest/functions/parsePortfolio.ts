import 'server-only';
import { inngest } from '@/lib/inngest/client';
import {
  extractAndSavePortfolioProfile,
  formatFriendlyPortfolioError,
  setPortfolioProfileState,
} from '@/lib/ai/parsePortfolio';
import { rebuildUserSkills } from '@/lib/skills/rebuild';

export const parsePortfolioJob = inngest.createFunction(
  {
    id: 'parse-portfolio-profile',
    retries: 2,
    triggers: [{ event: 'portfolio/parse.requested' }],
  },
  async ({ event, step }) => {
    const { userId, portfolioPdfPath, rawText } = event.data as {
      userId: string;
      portfolioPdfPath?: string;
      rawText?: string;
    };

    await step.run('mark-processing', () =>
      setPortfolioProfileState({ userId, status: 'PROCESSING', error: null }),
    );

    try {
      await step.run('extract-and-parse', () =>
        extractAndSavePortfolioProfile({ userId, portfolioPdfPath, rawText }),
      );

      const diff = await step.run('rebuild-skills', () => rebuildUserSkills(userId));

      return { status: 'READY', diff };
    } catch (err) {
      const safeMessage = formatFriendlyPortfolioError(err);
      await setPortfolioProfileState({
        userId,
        status: 'FAILED',
        error: safeMessage,
      });
      throw err;
    }
  },
);
