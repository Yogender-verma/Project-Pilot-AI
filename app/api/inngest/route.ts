import { NextRequest, NextResponse } from 'next/server';
import { serve } from 'inngest/next';
import { inngest } from '@/lib/inngest/client';
import { inngestFunctions } from '@/lib/inngest/functions';

export const maxDuration = 60;

const handler = serve({
  client: inngest,
  functions: inngestFunctions,
});

function hasValidSigningConfig(): boolean {
  if (process.env.NODE_ENV !== 'production') return true;
  return Boolean(process.env.INNGEST_SIGNING_KEY?.trim());
}

export async function GET(req: NextRequest, ctx: unknown) {
  if (!hasValidSigningConfig()) {
    return NextResponse.json({ error: 'Inngest signing key not configured' }, { status: 503 });
  }
  return handler.GET(req, ctx);
}

export async function POST(req: NextRequest, ctx: unknown) {
  if (!hasValidSigningConfig()) {
    return NextResponse.json({ error: 'Inngest signing key not configured' }, { status: 503 });
  }
  return handler.POST(req, ctx);
}

export async function PUT(req: NextRequest, ctx: unknown) {
  if (!hasValidSigningConfig()) {
    return NextResponse.json({ error: 'Inngest signing key not configured' }, { status: 503 });
  }
  return handler.PUT(req, ctx);
}
