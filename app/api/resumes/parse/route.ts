import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getAuthenticatedDbUser, parseAuthUserError } from '@/lib/auth/serverUser';
import { getConfig } from '@/lib/config';
import { checkDbRateLimit } from '@/lib/rateLimit';
import { formatRateLimitMessage } from '@/lib/rateLimitUtils';
import { verifySameOriginRequest } from '@/lib/security/csrf';
import {
  parseResumeStructured,
  saveAndRebuildParsedResume,
} from '@/lib/ai/parseResume';
import { parsedResumeSchema } from '@/lib/ai/schemas';

export const maxDuration = 60;

const pasteResumeSchema = z.object({
  rawText: z.string().trim().min(1, 'no text found, please paste your resume text'),
});

/**
 * POST /api/resumes/parse
 * Pasted-text fallback using the exact same structured parser + skill rebuild path.
 */
export async function POST(req: Request) {
  const csrfDenied = verifySameOriginRequest(req);
  if (csrfDenied) return csrfDenied;

  try {
    let dbUser;
    try {
      dbUser = await getAuthenticatedDbUser();
    } catch (authErr) {
      const mapped = parseAuthUserError(authErr);
      return NextResponse.json(
        { error: mapped?.error ?? 'Unauthorized' },
        { status: mapped?.status ?? 401 },
      );
    }

    const body = await req.json().catch(() => null);
    const parsedBody = pasteResumeSchema.safeParse(body);
    if (!parsedBody.success) {
      return NextResponse.json(
        { error: 'no text found, please paste your resume text' },
        { status: 400 },
      );
    }

    const rateLimits = await getConfig('rateLimits');
    const rate = await checkDbRateLimit({
      key: `resume-parse:${dbUser.authId}`,
      limit: rateLimits.resumeParseMax,
      windowMs: rateLimits.resumeParseWindowMs,
    });
    if (!rate.allowed) {
      const { retryAfterSeconds, message } = formatRateLimitMessage(
        'resume parse requests',
        rate.resetAt,
      );
      return NextResponse.json(
        { error: message, retryAfterSeconds },
        {
          status: 429,
          headers: { 'Retry-After': String(retryAfterSeconds) },
        },
      );
    }

    const { parsedJson, isFallback, rateLimited } = await parseResumeStructured(
      parsedBody.data.rawText,
    );
    const saved = await saveAndRebuildParsedResume(dbUser.id, parsedJson);

    return NextResponse.json({
      status: 'READY',
      parsedJson: saved.parsedJson,
      skillDiff: saved.skillDiff,
      isFallback,
      rateLimited,
    });
  } catch (error) {
    const code =
      error && typeof error === 'object' && 'code' in error
        ? String((error as { code?: unknown }).code)
        : '';
    console.error(
      'POST /api/resumes/parse error:',
      error instanceof Error ? `${error.name}${code ? ` (${code})` : ''}` : 'UnknownError',
    );
    return NextResponse.json({ error: 'Failed to parse resume text.' }, { status: 500 });
  }
}

/**
 * PATCH /api/resumes/parse
 * Saves user edits to ResumeProfile.parsedJson and triggers rebuildUserSkills().
 */
export async function PATCH(req: Request) {
  const csrfDenied = verifySameOriginRequest(req);
  if (csrfDenied) return csrfDenied;

  try {
    let dbUser;
    try {
      dbUser = await getAuthenticatedDbUser();
    } catch (authErr) {
      const mapped = parseAuthUserError(authErr);
      return NextResponse.json(
        { error: mapped?.error ?? 'Unauthorized' },
        { status: mapped?.status ?? 401 },
      );
    }

    const rateLimits = await getConfig('rateLimits');
    const rate = await checkDbRateLimit({
      key: `resume-parse:${dbUser.authId}`,
      limit: rateLimits.resumeParseMax,
      windowMs: rateLimits.resumeParseWindowMs,
    });
    if (!rate.allowed) {
      const { retryAfterSeconds, message } = formatRateLimitMessage(
        'resume profile updates',
        rate.resetAt,
      );
      return NextResponse.json(
        { error: message, retryAfterSeconds },
        {
          status: 429,
          headers: { 'Retry-After': String(retryAfterSeconds) },
        },
      );
    }

    const body = await req.json().catch(() => null);
    const candidate =
      body && typeof body === 'object' && 'parsedJson' in body
        ? (body as { parsedJson: unknown }).parsedJson
        : body;

    const validated = parsedResumeSchema.safeParse(candidate);
    if (!validated.success) {
      return NextResponse.json({ error: 'Invalid resume profile format.' }, { status: 400 });
    }

    const saved = await saveAndRebuildParsedResume(dbUser.id, validated.data);

    return NextResponse.json({
      status: 'READY',
      parsedJson: saved.parsedJson,
      skillDiff: saved.skillDiff,
    });
  } catch (error) {
    console.error(
      'PATCH /api/resumes/parse error:',
      error instanceof Error ? error.name : 'UnknownError',
    );
    return NextResponse.json({ error: 'Failed to update parsed resume.' }, { status: 500 });
  }
}
