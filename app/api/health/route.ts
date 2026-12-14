import { NextResponse } from 'next/server';
import { dbHealth, databaseMode, DatabaseUnavailableError } from '@/lib/db';

export const runtime = 'nodejs';

export async function GET() {
  try {
    await dbHealth();
    return NextResponse.json({ status: 'ok', database: databaseMode() });
  } catch (error) {
    if (error instanceof DatabaseUnavailableError) return NextResponse.json({ status: 'blocked', database: databaseMode(), detail: error.message }, { status: 503 });
    return NextResponse.json({ status: 'error', database: databaseMode() }, { status: 503 });
  }
}
