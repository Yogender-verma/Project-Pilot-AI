import { NextResponse } from 'next/server';

export async function PATCH() {
  return NextResponse.json(
    { error: 'Public portfolio visibility is disabled.' },
    { status: 410 },
  );
}
