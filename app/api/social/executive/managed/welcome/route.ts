import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { deleteManagedWelcome, managedWelcome, saveManagedWelcome } from '@/lib/executive/manager';
import { authRequired, bool, handleError, readJson, text } from '@/lib/http';

export const runtime = 'nodejs';

const NO_STORE = { headers: { 'Cache-Control': 'no-store' } };

/* Sir William's welcome post, for Kym, who manages his profile: { post: { id, title, body, pinned } | null }. */
export async function GET(request: Request) {
  try {
    return NextResponse.json(await managedWelcome(authRequired(await currentUser(request))), NO_STORE);
  } catch (error) { return handleError(error); }
}

/** Saves the words and whether it is pinned: { title, body, pinned }. */
export async function PUT(request: Request) {
  try {
    const user = authRequired(await currentUser(request));
    const data = await readJson(request);
    return NextResponse.json(await saveManagedWelcome(user, { title: text(data.title, 'title', 160).trim(), body: text(data.body, 'body', 20_000).trim(), pinned: bool(data.pinned, 'pinned') }), NO_STORE);
  } catch (error) { return handleError(error); }
}

export async function DELETE(request: Request) {
  try {
    return NextResponse.json(await deleteManagedWelcome(authRequired(await currentUser(request))), NO_STORE);
  } catch (error) { return handleError(error); }
}
