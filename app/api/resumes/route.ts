import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/server';
import { getAuthenticatedDbUser, parseAuthUserError } from '@/lib/auth/serverUser';
import { redactErrorForLog } from '@/lib/security/redact';
import { verifySameOriginRequest } from '@/lib/security/csrf';
import { getConfig } from '@/lib/config';
import { prisma } from '@/lib/prisma';
import { rebuildUserSkills } from '@/lib/skills/rebuild';
import { computeAndSaveReadiness } from '@/lib/readiness';
import { invalidateUserSummaryCache } from '@/lib/cache/userSummaryCache';
import { RESUMES_BUCKET } from '@/lib/storage/pdfUpload';
import {
  extractDisplayPdfFileName,
  parseTimestampIsoFromStoragePath,
} from '@/lib/storage/resumeDisplay';

/**
 * Returns a short-lived signed URL (TTL from AppConfig `cache.resumeSignedUrlSeconds`)
 * and file metadata for the authenticated owner's stored resume PDF. Never returns a public URL.
 */
export async function GET() {
  try {
    let user;
    try {
      user = await getAuthenticatedDbUser({
        extraSelect: {
          resumeUrl: true,
          resumePath: true,
          resumeProfile: {
            select: {
              status: true,
              error: true,
              parsedJson: true,
              updatedAt: true,
            },
          },
        },
      });
    } catch (authErr) {
      const mapped = parseAuthUserError(authErr);
      return NextResponse.json(
        { error: mapped?.error ?? 'Unauthorized' },
        { status: mapped?.status ?? 401 },
      );
    }

    const storagePath = user.resumePath || user.resumeUrl;
    if (!storagePath) {
      return NextResponse.json(
        {
          signedUrl: null,
          path: null,
          fileName: null,
          sizeBytes: null,
          uploadedAt: null,
          resumeProfile: user.resumeProfile ?? null,
        },
        { status: user.resumeProfile ? 200 : 404 },
      );
    }

    // Strict ownership verification: storage object must reside under caller's own authId prefix.
    if (!storagePath.startsWith(`${user.authId}/`)) {
      return NextResponse.json(
        { error: 'Forbidden', signedUrl: null, path: null },
        { status: 403 },
      );
    }

    const cacheCfg = await getConfig('cache');
    const expiresInSeconds = cacheCfg.resumeSignedUrlSeconds;

    const admin = createAdminClient();
    const bucket = admin.storage.from(RESUMES_BUCKET);
    const { data, error } = await bucket.createSignedUrl(storagePath, expiresInSeconds);

    if (error || !data?.signedUrl) {
      return NextResponse.json(
        { error: 'Failed to generate resume access URL' },
        { status: 500 },
      );
    }

    let sizeBytes: number | null = null;
    let uploadedAt: string | null =
      parseTimestampIsoFromStoragePath(storagePath) ??
      (user.resumeProfile?.updatedAt ? user.resumeProfile.updatedAt.toISOString() : null);

    if (typeof bucket.list === 'function') {
      const objectFileName = storagePath.slice(`${user.authId}/`.length);
      try {
        const listRes = await bucket.list(user.authId, {
          search: objectFileName,
          limit: 10,
        });
        const matched = listRes?.data?.find((item) => item.name === objectFileName);
        if (matched) {
          const rawSize =
            matched.metadata && typeof matched.metadata === 'object' && 'size' in matched.metadata
              ? Number((matched.metadata as { size?: unknown }).size)
              : NaN;
          if (Number.isFinite(rawSize) && rawSize > 0) {
            sizeBytes = rawSize;
          }
          const rawDate = matched.created_at || matched.updated_at;
          if (typeof rawDate === 'string' && rawDate) {
            uploadedAt = rawDate;
          }
        }
      } catch {
        // storage list metadata is best-effort
      }
    }

    return NextResponse.json({
      signedUrl: data.signedUrl,
      expiresInSeconds,
      path: storagePath,
      fileName: extractDisplayPdfFileName(storagePath),
      sizeBytes,
      uploadedAt,
      resumeProfile: user.resumeProfile ?? null,
    });
  } catch (error) {
    console.error('GET /api/resumes error:', redactErrorForLog(error));
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}

/**
 * Deletes the authenticated owner's stored resume PDF and ResumeProfile record.
 * Rebuilds automatic skills so already-confirmed / manual skills survive untouched.
 */
export async function DELETE(req?: Request) {
  if (req) {
    const csrfDenied = verifySameOriginRequest(req);
    if (csrfDenied) return csrfDenied;
  }

  try {
    let user;
    try {
      user = await getAuthenticatedDbUser({
        extraSelect: { resumeUrl: true, resumePath: true },
      });
    } catch (authErr) {
      const mapped = parseAuthUserError(authErr);
      return NextResponse.json(
        { error: mapped?.error ?? 'Unauthorized' },
        { status: mapped?.status ?? 401 },
      );
    }

    const ownedPaths = Array.from(
      new Set(
        [user.resumePath, user.resumeUrl].filter(
          (p): p is string => Boolean(p && p.startsWith(`${user.authId}/`)),
        ),
      ),
    );

    if (ownedPaths.length > 0) {
      const admin = createAdminClient();
      const { error: removeErr } = await admin.storage
        .from(RESUMES_BUCKET)
        .remove(ownedPaths);
      if (removeErr) {
        return NextResponse.json(
          { error: 'Failed to delete stored resume file.' },
          { status: 500 },
        );
      }
    }

    await prisma.$transaction([
      prisma.user.update({
        where: { id: user.id },
        data: { resumeUrl: null, resumePath: null },
      }),
      prisma.resumeProfile.deleteMany({
        where: { userId: user.id },
      }),
    ]);

    await rebuildUserSkills(user.id, { useAi: false });
    await computeAndSaveReadiness(user.id).catch(() => null);
    invalidateUserSummaryCache(user.id);

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('DELETE /api/resumes error:', redactErrorForLog(error));
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
