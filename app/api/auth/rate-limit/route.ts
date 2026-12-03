import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  checkAuthRateLimit,
  extractClientIpFromHeaders,
} from '@/lib/auth/rateLimitAuth';
import { verifySameOriginRequest } from '@/lib/security/csrf';

const authRateLimitBodySchema = z.object({
  action: z.enum(['login', 'signup', 'forgot-password']),
  email: z.string().trim().email().max(320),
  mode: z.enum(['consume', 'check', 'record_failure']).optional(),
});

export async function POST(request: NextRequest) {
  const csrfDenied = verifySameOriginRequest(request);
  if (csrfDenied) return csrfDenied;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { allowed: false, error: 'Invalid request body.' },
      { status: 400 },
    );
  }

  const parsed = authRateLimitBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { allowed: false, error: 'Valid action and email are required.' },
      { status: 400 },
    );
  }

  try {
    const ip = extractClientIpFromHeaders(request.headers);
    const result = await checkAuthRateLimit({
      action: parsed.data.action,
      ip,
      email: parsed.data.email,
      mode: parsed.data.mode,
    });

    if (!result.allowed) {
      return NextResponse.json(result, {
        status: 429,
        headers: {
          'Retry-After': String(result.retryAfterSeconds),
        },
      });
    }

    return NextResponse.json({ allowed: true, retryAfterSeconds: 0 }, { status: 200 });
  } catch (err) {
    console.error(
      'POST /api/auth/rate-limit error:',
      err instanceof Error ? err.name : 'UnknownError',
    );
    return NextResponse.json(
      { allowed: false, error: 'Rate limit service temporarily unavailable.' },
      { status: 503 },
    );
  }
}
