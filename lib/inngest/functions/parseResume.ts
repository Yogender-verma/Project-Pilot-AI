import 'server-only';
import { inngest } from '@/lib/inngest/client';
import {
  extractAndSaveResumeProfile,
  formatFriendlyResumeError,
  setResumeProfileState,
} from '@/lib/ai/parseResume';
import { rebuildUserSkills } from '@/lib/skills/rebuild';

export const parseResumeJob = inngest.createFunction(
  {
    id: 'parse-resume-profile',
    retries: 2,
    triggers: [{ event: 'resume/parse.requested' }],
  },
  async ({ event, step }) => {
    const { userId, resumePath, rawText } = event.data as {
      userId: string;
      resumePath?: string;
      rawText?: string;
    };

    await step.run('mark-processing', () =>
      setResumeProfileState({ userId, status: 'PROCESSING', error: null }),
    );

    try {
      await step.run('extract-and-parse', () =>
        extractAndSaveResumeProfile({ userId, resumePath, rawText }),
      );

      const diff = await step.run('rebuild-skills', () => rebuildUserSkills(userId));

      return { status: 'READY', diff };
    } catch (err) {
      const safeMessage = formatFriendlyResumeError(err);
      await setResumeProfileState({
        userId,
        status: 'FAILED',
        error: safeMessage,
      });
      throw err;
    }
  },
);
