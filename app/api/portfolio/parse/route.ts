import { NextResponse } from 'next/server';

const RETIRED_MESSAGE = 'Portfolio upload and parsing have been disabled.';

export async function POST() {
  return NextResponse.json({ error: RETIRED_MESSAGE }, { status: 410 });
}

export async function PATCH() {
  return NextResponse.json({ error: RETIRED_MESSAGE }, { status: 410 });
}
