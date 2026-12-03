import { NextResponse } from 'next/server';

export async function GET() {
  return NextResponse.json(
    { error: 'Public portfolio profiles are disabled.' },
    { status: 404 },
  );
}
