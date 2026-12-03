import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getAuthenticatedDbUser, parseAuthUserError } from '@/lib/auth/serverUser';
import { invalidateUserSummaryCache } from '@/lib/cache/userSummaryCache';
import { normalizeIanaTimeZone } from '@/lib/validation/timezone';
import { verifySameOriginRequest } from '@/lib/security/csrf';

export async function POST(request: Request) {
  const csrfDenied = verifySameOriginRequest(request);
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

    const body = await request.json().catch(() => null);
    const rawTimezone =
      body && typeof body === 'object' && 'timezone' in body
        ? (body as { timezone?: unknown }).timezone
        : undefined;

    const timezone = normalizeIanaTimeZone(rawTimezone, 'UTC');
    if (dbUser.timezone === timezone) {
      return NextResponse.json({ updated: false, timezone });
    }

    await prisma.user.update({
      where: { id: dbUser.id },
      data: { timezone },
    });
    invalidateUserSummaryCache(dbUser.id);

    return NextResponse.json({ updated: true, timezone });
  } catch (error) {
    console.error(
      'POST /api/settings/timezone error:',
      error instanceof Error ? error.name : 'UnknownError',
    );
    return NextResponse.json(
      { error: 'Failed to update timezone.' },
      { status: 500 },
    );
  }
}
