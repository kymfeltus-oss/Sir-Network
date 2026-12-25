import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { dbGet } from '@/lib/db';
import { handleError, readJson, safeUrl, text } from '@/lib/http';
import { authRequired } from '@/lib/http';
import { deleteOwnedRecord, updateOwnedRecord } from '@/lib/sir';
import { getPostById, validateSocialPost } from '@/lib/social';

export const runtime = 'nodejs';

export async function GET(request: Request, context: { params: Promise<{ rid: string }> }) {
  try {
    const { rid } = await context.params;
    const post = await getPostById(Number(rid), await currentUser(request));
    if (!post) throw new Error('Content unavailable.');
    return NextResponse.json(post);
  } catch (error) { return handleError(error); }
}

export async function PUT(request: Request, context: { params: Promise<{ rid: string }> }) {
  try {
    const { rid } = await context.params;
    const user = authRequired(await currentUser(request));
    const existing = await dbGet<any>('SELECT * FROM records WHERE id=? AND owner=? AND kind=\'post\'', [Number(rid), user.id]);
    if (!existing) throw new Error('Content unavailable.');
    const data = await readJson(request);
    const title = text(data.title, 'title', 160);
    const body = text(data.body, 'body', 20_000, false);
    const extra = { format: String(data.format || 'text'), media: safeUrl(data.media), source: safeUrl(data.source) };
    const visibility = String(data.visibility || existing.visibility), state = String(data.state || existing.state);
    validateSocialPost(extra.format, extra.media, visibility, state);
    await updateOwnedRecord(Number(rid), user, { kind: 'post', title, body, extra: JSON.stringify(extra), visibility, state });
    return NextResponse.json({ ok: true, id: Number(rid) });
  } catch (error) { return handleError(error); }
}

export async function DELETE(request: Request, context: { params: Promise<{ rid: string }> }) {
  try {
    const { rid } = await context.params;
    const user = authRequired(await currentUser(request));
    return NextResponse.json(await deleteOwnedRecord(Number(rid), user, 'post'));
  } catch (error) { return handleError(error); }
}
