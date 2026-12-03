import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/server';
import { getAuthenticatedDbUser, parseAuthUserError } from '@/lib/auth/serverUser';
import { prisma } from '@/lib/prisma';
import { getAllConfig } from '@/lib/config';
import { checkDbRateLimit } from '@/lib/rateLimit';
import { verifySameOriginRequest } from '@/lib/security/csrf';
import { redactErrorForLog } from '@/lib/security/redact';
import { inngest } from '@/lib/inngest/client';
import { extractPdfText } from '@/lib/pdf';
import { computeAndSaveReadiness } from '@/lib/readiness';
import { invalidateUserSummaryCache } from '@/lib/cache/userSummaryCache';
import {
  formatFriendlyResumeError,
  parseResumeStructured,
  runResumeParsePipeline,
  saveAndRebuildParsedResume,
} from '@/lib/ai/parseResume';
import {
  RESUMES_BUCKET,
  sanitizePdfFileName,
  uploadPdfToPrivateBucket,
  validatePdfUpload,
} from '@/lib/storage/pdfUpload';
import { extractDisplayPdfFileName } from '@/lib/storage/resumeDisplay';

export const maxDuration = 60;

export async function POST(req: Request) {
  const csrfDenied = verifySameOriginRequest(req);
  if (csrfDenied) return csrfDenied;

  try {
    let dbUser;
    try {
      dbUser = await getAuthenticatedDbUser({
        extraSelect: { resumeUrl: true, resumePath: true },
      });
    } catch (authErr) {
      const mapped = parseAuthUserError(authErr);
      return NextResponse.json(
        { error: mapped?.error ?? 'Unauthorized' },
        { status: mapped?.status ?? 401 },
      );
    }

    const { aiLimits, rateLimits } = await getAllConfig();
    const rate = await checkDbRateLimit({
      key: `resume-upload:${dbUser.authId}`,
      limit: rateLimits.resumeUploadMax,
      windowMs: rateLimits.resumeUploadWindowMs,
    });
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Too many resume uploads. Please try again shortly.' },
        {
          status: 429,
          headers: {
            'Retry-After': String(Math.ceil((rate.resetAt - Date.now()) / 1000)),
          },
        },
      );
    }

    const formData = await req.formData();
    const validated = await validatePdfUpload(formData.get('file'), aiLimits.maxPdfBytes);
    if (!validated.ok) {
      return NextResponse.json({ error: validated.error }, { status: validated.status });
    }

    const admin = createAdminClient();
    const safeName = sanitizePdfFileName(validated.file.name, 'resume.pdf');
    const nowMs = Date.now();
    const uploadedAt = new Date(nowMs).toISOString();
    const objectPath = `${dbUser.authId}/${nowMs}-${safeName}`;
    const previousPaths = Array.from(
      new Set(
        [dbUser.resumePath, dbUser.resumeUrl].filter(
          (p): p is string => Boolean(p && p !== objectPath && p.startsWith(`${dbUser.authId}/`)),
        ),
      ),
    );
    const isReplace = previousPaths.length > 0;

    const uploaded = await uploadPdfToPrivateBucket({
      admin,
      objectPath,
      buffer: validated.buffer,
      maxPdfBytes: aiLimits.maxPdfBytes,
    });
    if (!uploaded.ok) {
      console.error(`Resume storage ${uploaded.stage} error:`, redactErrorForLog(uploaded.error));
      return NextResponse.json(
        {
          error:
            uploaded.stage === 'bucket'
              ? 'Storage initialization failed.'
              : 'Failed to upload resume to storage.',
        },
        { status: 500 },
      );
    }

    const useInngest = Boolean(process.env.INNGEST_EVENT_KEY?.trim());

    // When replacing inline, validate extraction and parsing before overwriting DB or removing the old file.
    if (isReplace && !useInngest) {
      try {
        const extracted = await extractPdfText(validated.buffer);
        const parsed = await parseResumeStructured(extracted.text);

        await prisma.user.update({
          where: { id: dbUser.id },
          data: { resumeUrl: objectPath, resumePath: objectPath },
        });

        const saved = await saveAndRebuildParsedResume(dbUser.id, parsed.parsedJson);
        await computeAndSaveReadiness(dbUser.id).catch(() => null);
        invalidateUserSummaryCache(dbUser.id);

        await admin.storage.from(RESUMES_BUCKET).remove(previousPaths).catch(() => {});

        return NextResponse.json(
          {
            path: objectPath,
            fileName: extractDisplayPdfFileName(objectPath, validated.file.name),
            sizeBytes: validated.buffer.length,
            uploadedAt,
            parseStatus: 'READY',
            parsedJson: saved.parsedJson,
            skillDiff: saved.skillDiff,
          },
          { status: 201 },
        );
      } catch (replaceErr) {
        await admin.storage.from(RESUMES_BUCKET).remove([objectPath]).catch(() => {});
        return NextResponse.json(
          {
            error: formatFriendlyResumeError(replaceErr),
            parseStatus: 'FAILED',
            keptPrevious: true,
          },
          { status: 422 },
        );
      }
    }

    try {
      await prisma.user.update({
        where: { id: dbUser.id },
        data: { resumeUrl: objectPath, resumePath: objectPath },
      });
    } catch (dbErr) {
      await admin.storage.from(RESUMES_BUCKET).remove([objectPath]).catch(() => {});
      throw dbErr;
    }

    if (previousPaths.length > 0) {
      await admin.storage.from(RESUMES_BUCKET).remove(previousPaths).catch(() => {});
    }

    let parseStatus: 'PENDING' | 'READY' | 'FAILED' | null = null;
    let parseError: string | null = null;
    let parsedJson: unknown = null;
    let skillDiff: unknown = null;
    let dispatchedToInngest = false;

    if (useInngest) {
      await prisma.resumeProfile.upsert({
        where: { userId: dbUser.id },
        update: { status: 'PENDING', error: null },
        create: {
          userId: dbUser.id,
          status: 'PENDING',
          error: null,
          parsedJson: {},
        },
      });

      try {
        await inngest.send({
          name: 'resume/parse.requested',
          data: { userId: dbUser.id, resumePath: objectPath },
        });
        dispatchedToInngest = true;
        parseStatus = 'PENDING';
      } catch (err) {
        console.error(
          'Failed to enqueue resume parse job:',
          err instanceof Error ? err.name : 'UnknownError',
        );
      }
    }

    if (!dispatchedToInngest) {
      const inlineRes = await runResumeParsePipeline({
        userId: dbUser.id,
        buffer: validated.buffer,
        resumePath: objectPath,
        timeoutMs: aiLimits.streamTimeoutMs,
      });
      parseStatus = inlineRes.status;
      if (inlineRes.status === 'READY') {
        parsedJson = inlineRes.parsedJson;
        skillDiff = inlineRes.skillDiff;
        await computeAndSaveReadiness(dbUser.id).catch(() => null);
      } else {
        parseError = inlineRes.error;
      }
    }

    invalidateUserSummaryCache(dbUser.id);

    return NextResponse.json(
      {
        path: objectPath,
        fileName: extractDisplayPdfFileName(objectPath, validated.file.name),
        sizeBytes: validated.buffer.length,
        uploadedAt,
        parseStatus,
        ...(parseError ? { error: parseError } : {}),
        ...(parsedJson ? { parsedJson } : {}),
        ...(skillDiff ? { skillDiff } : {}),
      },
      { status: 201 },
    );
  } catch (error) {
    console.error(
      'POST /api/resumes/upload error:',
      error instanceof Error ? error.name : 'UnknownError',
    );
    return NextResponse.json({ error: 'Failed to upload resume.' }, { status: 500 });
  }
}
