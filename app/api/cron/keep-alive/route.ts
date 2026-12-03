import { redactErrorForLog } from '@/lib/security/redact';
import { verifyCronSecretHeader } from '@/lib/security/cronAuth';
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

/**
 * Lightweight database ping endpoint for Vercel Cron to prevent free-tier inactivity pauses.
 */
export async function GET(req: Request) {
  const unauthorized = verifyCronSecretHeader(req.headers.get('authorization'));
  if (unauthorized) {
    return unauthorized;
  }

  try {
    await prisma.$queryRaw`SELECT 1`;
    return NextResponse.json({ ok: true, timestamp: new Date().toISOString() });
  } catch (error) {
    console.error('[CRON_KEEP_ALIVE]', redactErrorForLog(error));
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
