import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { getConfig } from '@/lib/config';
import { generateStructuredJson } from '@/lib/ai/client';
import { buildParsePortfolioPrompt } from '@/lib/ai/prompts';
import { parsedPortfolioSchema, type ParsedPortfolioData } from '@/lib/ai/schemas';
import { extractPdfText, PdfExtractionError } from '@/lib/pdf';
import { createAdminClient } from '@/lib/supabase/server';
import { getSkillAliasCatalog } from '@/lib/skills/catalog';
import { matchSkills } from '@/lib/skills/match';
import { rebuildUserSkills, type RebuildUserSkillsDiff } from '@/lib/skills/rebuild';

const DEFAULT_RESUMES_BUCKET = process.env.SUPABASE_RESUMES_BUCKET || 'resumes';

function buildDeterministicPortfolioFallback(
  boundedText: string,
  matchedSkillNames: string[],
): ParsedPortfolioData {
  const links = Array.from(
    new Set(boundedText.match(/https?:\/\/[^\s)>,]+/gi) || []),
  ).slice(0, 30);

  return {
    projects: [],
    skills: matchedSkillNames,
    links,
    rawText: boundedText,
  };
}

export function formatFriendlyPortfolioError(err: unknown): string {
  if (err instanceof PdfExtractionError) {
    if (/no text found/i.test(err.message)) {
      return 'no text found, please paste your portfolio project descriptions';
    }
    return err.message;
  }
  if (err instanceof Error && err.message.trim()) {
    const msg = err.message.trim();
    if (/no text found/i.test(msg)) {
      return 'no text found, please paste your portfolio project descriptions';
    }
    if (/timeout/i.test(msg)) {
      return 'Portfolio parsing timed out. Please try again or paste your project text.';
    }
    if (msg.length <= 160 && !/postgres|supabase|token|key|secret/i.test(msg)) {
      return msg;
    }
  }
  return 'Portfolio parsing failed. Please paste your portfolio project descriptions instead.';
}

export async function parsePortfolioStructured(rawText: string): Promise<{
  parsedJson: ParsedPortfolioData;
  isFallback: boolean;
  rateLimited?: boolean;
}> {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error('no text found, please paste your portfolio project descriptions');
  }

  const [aiLimits, catalog] = await Promise.all([
    getConfig('aiLimits'),
    getSkillAliasCatalog(),
  ]);

  const boundedText = trimmed.slice(0, aiLimits.maxResumeChars);
  const deterministicMatches = matchSkills(boundedText, catalog);
  const matchedSkillNames = Array.from(deterministicMatches.keys())
    .map((id) => catalog.skillsById.get(id)?.name)
    .filter((name): name is string => Boolean(name));

  const aiResult = await generateStructuredJson({
    prompt: buildParsePortfolioPrompt(boundedText),
    schema: parsedPortfolioSchema,
    timeoutMs: aiLimits.jsonTimeoutMs,
    fallback: () => buildDeterministicPortfolioFallback(boundedText, matchedSkillNames),
  });

  const mergedSkills = Array.from(
    new Set([...aiResult.data.skills, ...matchedSkillNames]),
  ).slice(0, 150);

  return {
    parsedJson: {
      ...aiResult.data,
      skills: mergedSkills,
      rawText: boundedText,
    },
    isFallback: aiResult.isFallback,
    rateLimited: aiResult.rateLimited,
  };
}

export async function setPortfolioProfileState(params: {
  userId: string;
  status: 'PENDING' | 'PROCESSING' | 'FAILED';
  error?: string | null;
}) {
  const { userId, status, error = null } = params;
  await prisma.portfolioProfile.upsert({
    where: { userId },
    update: { status, error },
    create: { userId, status, error, parsedJson: {} },
  });
}

export async function saveAndRebuildParsedPortfolio(
  userId: string,
  inputJson: unknown,
): Promise<{
  parsedJson: ParsedPortfolioData;
  skillDiff: RebuildUserSkillsDiff;
}> {
  const validated = parsedPortfolioSchema.parse(inputJson);

  await prisma.portfolioProfile.upsert({
    where: { userId },
    update: {
      status: 'READY',
      error: null,
      parsedJson: validated as unknown as Prisma.InputJsonValue,
    },
    create: {
      userId,
      status: 'READY',
      error: null,
      parsedJson: validated as unknown as Prisma.InputJsonValue,
    },
  });

  const skillDiff = await rebuildUserSkills(userId, { useAi: false });
  return { parsedJson: validated, skillDiff };
}

export async function extractAndSavePortfolioProfile(params: {
  userId: string;
  buffer?: Buffer;
  portfolioPdfPath?: string;
  rawText?: string;
}): Promise<{
  parsedJson: ParsedPortfolioData;
  isFallback: boolean;
  rateLimited?: boolean;
}> {
  const { userId, buffer, portfolioPdfPath, rawText } = params;
  let sourceText = typeof rawText === 'string' ? rawText.trim() : '';

  if (!sourceText) {
    let pdfBuffer = buffer;
    if (!pdfBuffer && portfolioPdfPath) {
      const admin = createAdminClient();
      const { data: blob, error: dlErr } = await admin.storage
        .from(DEFAULT_RESUMES_BUCKET)
        .download(portfolioPdfPath);

      if (dlErr || !blob) {
        throw new Error('Failed to download portfolio PDF from storage.');
      }
      pdfBuffer = Buffer.from(await blob.arrayBuffer());
    }

    if (!pdfBuffer) {
      throw new PdfExtractionError('no text found, please paste your portfolio project descriptions');
    }

    const extracted = await extractPdfText(pdfBuffer);
    sourceText = extracted.text;
  }

  const parsed = await parsePortfolioStructured(sourceText);

  await prisma.portfolioProfile.upsert({
    where: { userId },
    update: {
      status: 'READY',
      error: null,
      parsedJson: parsed.parsedJson as unknown as Prisma.InputJsonValue,
    },
    create: {
      userId,
      status: 'READY',
      error: null,
      parsedJson: parsed.parsedJson as unknown as Prisma.InputJsonValue,
    },
  });

  return parsed;
}

/**
 * Shared portfolio parse pipeline used by both the Inngest worker and inline upload fallback.
 * Always transitions PortfolioProfile to READY or FAILED (never leaves PENDING).
 */
export async function runPortfolioParsePipeline(params: {
  userId: string;
  buffer?: Buffer;
  portfolioPdfPath?: string;
  rawText?: string;
  timeoutMs?: number;
  rethrowOnError?: boolean;
}): Promise<
  | {
      status: 'READY';
      parsedJson: ParsedPortfolioData;
      skillDiff: RebuildUserSkillsDiff;
      isFallback: boolean;
      rateLimited?: boolean;
    }
  | {
      status: 'FAILED';
      error: string;
    }
> {
  const {
    userId,
    buffer,
    portfolioPdfPath,
    rawText,
    timeoutMs,
    rethrowOnError = false,
  } = params;

  await setPortfolioProfileState({ userId, status: 'PROCESSING', error: null });

  const execute = async () => {
    const parsed = await extractAndSavePortfolioProfile({
      userId,
      buffer,
      portfolioPdfPath,
      rawText,
    });
    const skillDiff = await rebuildUserSkills(userId);
    return {
      status: 'READY' as const,
      parsedJson: parsed.parsedJson,
      skillDiff,
      isFallback: parsed.isFallback,
      rateLimited: parsed.rateLimited,
    };
  };

  try {
    if (timeoutMs && timeoutMs > 0) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          execute(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('Portfolio parse timeout')), timeoutMs);
          }),
        ]);
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    return await execute();
  } catch (err) {
    const friendly = formatFriendlyPortfolioError(err);
    await setPortfolioProfileState({
      userId,
      status: 'FAILED',
      error: friendly,
    }).catch(() => {});
    if (rethrowOnError) {
      throw err;
    }
    return { status: 'FAILED', error: friendly };
  }
}
