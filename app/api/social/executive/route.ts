import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { ownExecutiveProfile, publishExecutiveProfile, saveExecutiveDraft } from '@/lib/executive/profile';
import { ApiError, authRequired, bool, handleError, readJson } from '@/lib/http';

export const runtime = 'nodejs';

/* The signed-in account's own executive profile. No request can name another account: it always comes from the session. */

const NO_STORE = { headers: { 'Cache-Control': 'no-store' } };

export async function GET(request: Request) {
  try {
    return NextResponse.json(await ownExecutiveProfile(authRequired(await currentUser(request))), NO_STORE);
  } catch (error) { return handleError(error); }
}

function onlyKeys(data: Record<string, unknown>, keys: string[]) {
  if (Object.keys(data).some(key => !keys.includes(key))) throw new ApiError('The request has a field that is not accepted.', 400);
}

/** Saves the draft: { version, content }. Visitors see it once it is published. */
export async function PUT(request: Request) {
  try {
    const user = authRequired(await currentUser(request));
    const data = await readJson(request);
    onlyKeys(data, ['version', 'content']);
    return NextResponse.json(await saveExecutiveDraft(user, data.version, data.content), NO_STORE);
  } catch (error) { return handleError(error); }
}

/** Publishes the draft, or takes the profile down: { version, published }. */
export async function POST(request: Request) {
  try {
    const user = authRequired(await currentUser(request));
    const data = await readJson(request);
    onlyKeys(data, ['version', 'published']);
    return NextResponse.json(await publishExecutiveProfile(user, data.version, bool(data.published, 'published')), NO_STORE);
  } catch (error) { return handleError(error); }
}
