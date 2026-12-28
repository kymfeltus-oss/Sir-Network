import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { managedProfile, publishManagedProfile, saveManagedDraft } from '@/lib/executive/manager';
import { ApiError, authRequired, bool, handleError, readJson } from '@/lib/http';

export const runtime = 'nodejs';

/* Sir William's executive profile, for Kym, who manages it. The same requests as for one's own at /api/social/executive. */

const NO_STORE = { headers: { 'Cache-Control': 'no-store' } };

export async function GET(request: Request) {
  try {
    return NextResponse.json(await managedProfile(authRequired(await currentUser(request))), NO_STORE);
  } catch (error) { return handleError(error); }
}

function onlyKeys(data: Record<string, unknown>, keys: string[]) {
  if (Object.keys(data).some(key => !keys.includes(key))) throw new ApiError('The request has a field that is not accepted.', 400);
}

export async function PUT(request: Request) {
  try {
    const user = authRequired(await currentUser(request));
    const data = await readJson(request);
    onlyKeys(data, ['version', 'content']);
    return NextResponse.json(await saveManagedDraft(user, data.version, data.content), NO_STORE);
  } catch (error) { return handleError(error); }
}

export async function POST(request: Request) {
  try {
    const user = authRequired(await currentUser(request));
    const data = await readJson(request);
    onlyKeys(data, ['version', 'published']);
    return NextResponse.json(await publishManagedProfile(user, data.version, bool(data.published, 'published')), NO_STORE);
  } catch (error) { return handleError(error); }
}
