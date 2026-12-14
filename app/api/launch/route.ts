import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { DatabaseUnavailableError } from '@/lib/db';
import { LAUNCH, launchForUser } from '@/lib/sir';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    return NextResponse.json(await launchForUser(await currentUser(request)));
  } catch (error) {
    if (error instanceof DatabaseUnavailableError) return NextResponse.json({ ...LAUNCH, rsvp: false });
    throw error;
  }
}
