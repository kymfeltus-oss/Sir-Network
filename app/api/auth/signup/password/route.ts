import { NextResponse } from 'next/server';
import { handleError, readJson, text } from '@/lib/http';
import { saveSignupPassword } from '@/lib/signup';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const data = await readJson(request);
    const draftId = text(data.draftId, 'draftId', 80);
    const password = text(data.password, 'password', 128);
    return NextResponse.json(await saveSignupPassword(draftId, password), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}
