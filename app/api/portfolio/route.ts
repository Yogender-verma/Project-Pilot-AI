import { NextResponse } from 'next/server';

const RETIRED_MESSAGE = 'Portfolio routes have been disabled.';

export async function GET() {
  return NextResponse.json({ error: RETIRED_MESSAGE }, { status: 410 });
}

export async function DELETE() {
  return NextResponse.json({ error: RETIRED_MESSAGE }, { status: 410 });
}
