import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { ApiError, authRequired, handleError, readJson } from '@/lib/http';
import {
  addSocietyComment,
  addSocietyThreadReply,
  advanceBenefit,
  createSocietyPost,
  createSocietyThread,
  defaultSociety,
  deleteSocietyPost,
  listBenefits,
  listSocietyCollections,
  listSocietyPosts,
  listSocietyThreads,
  massMessageSociety,
  requireSocietyCreator,
  setSocietyLiveGate,
  societyLiveState,
  societyState,
  societyViewerContext,
  togglePostLike,
  togglePostSave,
  updateSocietyPost,
  voteOnSocietyPoll
} from '@/lib/society';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ path: string[] }> };
function parts(values: string[]) { return (values || []).map(decodeURIComponent); }
function id(value: string | undefined) { const n = Number(value || 0); if (!Number.isSafeInteger(n) || n < 1) throw new ApiError('Invalid identifier.', 400); return n; }

export async function GET(request: Request, context: Context) {
  try {
    const path = parts((await context.params).path || []);
    const society = await defaultSociety();
    const user = await currentUser(request);
    if (path.length === 0 || path[0] === 'state') return NextResponse.json(await societyState(request), { headers: { 'Cache-Control': 'no-store' } });
    if (path[0] === 'posts') return NextResponse.json({ items: await listSocietyPosts(request, user, society.id) }, { headers: { 'Cache-Control': 'no-store' } });
    if (path[0] === 'collections') return NextResponse.json({ items: await listSocietyCollections(request, user, society.id) }, { headers: { 'Cache-Control': 'no-store' } });
    if (path[0] === 'threads') return NextResponse.json({ items: await listSocietyThreads(request, user, society.id) }, { headers: { 'Cache-Control': 'no-store' } });
    if (path[0] === 'live') return NextResponse.json(await societyLiveState(request, user, society.id), { headers: { 'Cache-Control': 'no-store' } });
    if (path[0] === 'benefits') {
      requireSocietyCreator(await societyViewerContext(request, user, society.id));
      return NextResponse.json({ items: await listBenefits(society.id) }, { headers: { 'Cache-Control': 'no-store' } });
    }
    return NextResponse.json({ detail: 'Society route not found.' }, { status: 404 });
  } catch (error) { return handleError(error); }
}

export async function POST(request: Request, context: Context) {
  try {
    const path = parts((await context.params).path || []);
    const society = await defaultSociety();
    const user = await currentUser(request);
    const viewer = await societyViewerContext(request, user, society.id);

    if (path[0] === 'posts' && path.length === 1) {
      const creator = requireSocietyCreator(viewer);
      return NextResponse.json(await createSocietyPost(creator, society.id, await readJson(request)), { status: 201 });
    }
    if (path[0] === 'posts' && path[2] === 'like') return NextResponse.json(await togglePostLike(authRequired(user), id(path[1])));
    if (path[0] === 'posts' && path[2] === 'save') return NextResponse.json(await togglePostSave(authRequired(user), id(path[1])));
    if (path[0] === 'posts' && path[2] === 'comments') {
      const body = await readJson(request);
      return NextResponse.json(await addSocietyComment(authRequired(user), id(path[1]), String(body.body || '')), { status: 201 });
    }
    if (path[0] === 'posts' && path[2] === 'vote') {
      const body = await readJson(request);
      return NextResponse.json(await voteOnSocietyPoll(authRequired(user), id(path[1]), id(String(body.optionId || ''))));
    }
    if (path[0] === 'threads' && path.length === 1) {
      const body = await readJson(request);
      return NextResponse.json(await createSocietyThread(authRequired(user), society.id, body, viewer.tierRank), { status: 201 });
    }
    if (path[0] === 'threads' && path[2] === 'replies') {
      const body = await readJson(request);
      return NextResponse.json(await addSocietyThreadReply(authRequired(user), id(path[1]), String(body.body || ''), viewer.tierRank), { status: 201 });
    }
    if (path[0] === 'messages' && path[1] === 'mass') {
      const creator = requireSocietyCreator(viewer);
      const body = await readJson(request);
      return NextResponse.json(await massMessageSociety(creator, society.id, String(body.audience || 'all'), String(body.body || '')));
    }
    if (path[0] === 'benefits' && path[2] === 'advance') {
      requireSocietyCreator(viewer);
      return NextResponse.json(await advanceBenefit(id(path[1])));
    }
    if (path[0] === 'live' && path[1] === 'access') {
      const live = await societyLiveState(request, user, society.id);
      if (!live.isLive) return NextResponse.json({ allowed:false, url:live.hubUrl, reason:'offline' });
      if (!live.allowed) return NextResponse.json({ allowed:false, requiredTier:live.requiredTier, reason:'membership' }, { status: 403 });
      return NextResponse.json({ allowed:true, url:live.viewerUrl });
    }
    return NextResponse.json({ detail: 'Society route not found.' }, { status: 404 });
  } catch (error) { return handleError(error); }
}

export async function PUT(request: Request, context: Context) {
  try {
    const path = parts((await context.params).path || []);
    const society = await defaultSociety();
    const user = await currentUser(request);
    const viewer = await societyViewerContext(request, user, society.id);
    if (path[0] === 'posts' && path[1]) return NextResponse.json(await updateSocietyPost(requireSocietyCreator(viewer), id(path[1]), await readJson(request)));
    if (path[0] === 'live') {
      const body = await readJson(request);
      return NextResponse.json(await setSocietyLiveGate(requireSocietyCreator(viewer), Number(body.minTierRank)));
    }
    return NextResponse.json({ detail: 'Society route not found.' }, { status: 404 });
  } catch (error) { return handleError(error); }
}

export async function DELETE(request: Request, context: Context) {
  try {
    const path = parts((await context.params).path || []);
    const society = await defaultSociety();
    const user = await currentUser(request);
    const viewer = await societyViewerContext(request, user, society.id);
    if (path[0] === 'posts' && path[1]) return NextResponse.json(await deleteSocietyPost(requireSocietyCreator(viewer), id(path[1])));
    return NextResponse.json({ detail: 'Society route not found.' }, { status: 404 });
  } catch (error) { return handleError(error); }
}
