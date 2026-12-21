import { NextResponse } from 'next/server';
import { handleError } from '@/lib/http';
import { usernameAvailable, usernameSuggestions } from '@/lib/signup';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const name = new URL(request.url).searchParams.get('name')?.trim() || '';
    const username = new URL(request.url).searchParams.get('username')?.trim().toLowerCase() || '';
    return NextResponse.json({ available: username ? await usernameAvailable(username) : false, suggestions: name ? await usernameSuggestions(name) : [] }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}
