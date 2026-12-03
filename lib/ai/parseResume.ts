import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { getConfig } from '@/lib/config';
import { generateStructuredJson } from '@/lib/ai/client';
import { buildParseResumePrompt } from '@/lib/ai/prompts';
import { parsedResumeSchema, type ParsedResumeData } from '@/lib/ai/schemas';
import { extractPdfText, PdfExtractionError } from '@/lib/pdf';
import { createAdminClient } from '@/lib/supabase/server';
import { getSkillAliasCatalog } from '@/lib/skills/catalog';
import { matchSkills } from '@/lib/skills/match';
import { rebuildUserSkills, type RebuildUserSkillsDiff } from '@/lib/skills/rebuild';

const DEFAULT_RESUMES_BUCKET = process.env.SUPABASE_RESUMES_BUCKET || 'resumes';

function buildDeterministicFallback(boundedText: string, matchedSkillNames: string[]): ParsedResumeData {
  const links = Array.from(
    new Set(boundedText.match(/https?:\/\/[^\s)>,]+/gi) || []),
  ).slice(0, 20);

  return {
    contact: { name: '', email: '', phone: '', location: '' },
    education: [],
    experience: [],
    projects: [],
    skills: matchedSkillNames,
    links,
    rawText: boundedText,
  };
}

/**
 * Parses resume text into a Zod-validated ResumeProfile payload via lib/ai/.
 * Never logs raw resume text or PII.
 */
export async function parseResumeStructured(rawText: string): Promise<{
  parsedJson: ParsedResumeData;
  isFallback: boolean;
  rateLimited?: boolean;
}> {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error('no text found, please paste your resume text');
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
    prompt: buildParseResumePrompt(boundedText),
    schema: parsedResumeSchema,
    timeoutMs: aiLimits.jsonTimeoutMs,
    fallback: () => buildDeterministicFallback(boundedText, matchedSkillNames),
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

/**
 * Persists a validated parsed resume profile for the user and triggers
 * rebuildUserSkills(userId) so skill extraction stays synchronized.
 */
export async function saveAndRebuildParsedResume(
  userId: string,
  inputJson: unknown,
): Promise<{
  parsedJson: ParsedResumeData;
  skillDiff: RebuildUserSkillsDiff;
}> {
  const validated = parsedResumeSchema.parse(inputJson);

  await prisma.resumeProfile.upsert({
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

export function formatFriendlyResumeError(err: unknown): string {
  if (err instanceof PdfExtractionError) {
    return err.message;
  }
  if (err instanceof Error && err.message.trim()) {
    const msg = err.message.trim();
    if (/no text found/i.test(msg)) {
      return 'no text found, please paste your resume text';
    }
    if (/timeout/i.test(msg)) {
      return 'Resume parsing timed out. Please try again or paste your resume text.';
    }
    if (msg.length <= 160 && !/postgres|supabase|token|key|secret/i.test(msg)) {
      return msg;
    }
  }
  return 'Resume parsing failed. Please paste your resume text instead.';
}

export async function setResumeProfileState(params: {
  userId: string;
  status: 'PENDING' | 'PROCESSING' | 'FAILED';
  error?: string | null;
}) {
  const { userId, status, error = null } = params;
  await prisma.resumeProfile.upsert({
    where: { userId },
    update: { status, error },
    create: { userId, status, error, parsedJson: {} },
  });
}

export async function extractAndSaveResumeProfile(params: {
  userId: string;
  buffer?: Buffer;
  resumePath?: string;
  rawText?: string;
}): Promise<{
  parsedJson: ParsedResumeData;
  isFallback: boolean;
  rateLimited?: boolean;
}> {
  const { userId, buffer, resumePath, rawText } = params;
  let sourceText = typeof rawText === 'string' ? rawText.trim() : '';

  if (!sourceText) {
    let pdfBuffer = buffer;
    if (!pdfBuffer && resumePath) {
      const admin = createAdminClient();
      const { data: blob, error: dlErr } = await admin.storage
        .from(DEFAULT_RESUMES_BUCKET)
        .download(resumePath);

      if (dlErr || !blob) {
        throw new Error('Failed to download resume PDF from storage.');
      }
      pdfBuffer = Buffer.from(await blob.arrayBuffer());
    }

    if (!pdfBuffer) {
      throw new PdfExtractionError('no text found, please paste your resume text');
    }

    const extracted = await extractPdfText(pdfBuffer);
    sourceText = extracted.text;
  }

  const parsed = await parseResumeStructured(sourceText);

  await prisma.resumeProfile.upsert({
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
 * Shared resume parse pipeline used by both the Inngest worker and inline upload fallback.
 * Always transitions ResumeProfile to READY or FAILED (never leaves PENDING).
 */
export async function runResumeParsePipeline(params: {
  userId: string;
  buffer?: Buffer;
  resumePath?: string;
  rawText?: string;
  timeoutMs?: number;
  rethrowOnError?: boolean;
}): Promise<
  | {
      status: 'READY';
      parsedJson: ParsedResumeData;
      skillDiff: RebuildUserSkillsDiff;
      isFallback: boolean;
      rateLimited?: boolean;
    }
  | {
      status: 'FAILED';
      error: string;
    }
> {
  const { userId, buffer, resumePath, rawText, timeoutMs, rethrowOnError = false } = params;

  await setResumeProfileState({ userId, status: 'PROCESSING', error: null });

  const execute = async () => {
    const parsed = await extractAndSaveResumeProfile({
      userId,
      buffer,
      resumePath,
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
            timer = setTimeout(() => reject(new Error('Resume parse timeout')), timeoutMs);
          }),
        ]);
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    return await execute();
  } catch (err) {
    const friendly = formatFriendlyResumeError(err);
    await setResumeProfileState({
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
