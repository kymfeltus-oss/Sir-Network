import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { isPlatformAdmin, platformStatus } from '@/lib/platform-admin';
import { ApiError, authRequired, handleError, readJson } from '@/lib/http';
import { isNativeAppShell, NATIVE_MEMBERSHIP_MESSAGE } from '@/lib/native-shell';
import {
  addSocietyComment,
  addSocietyThreadReply,
  advanceBenefit,
  createSocietyCollection,
  createSocietyPost,
  createSocietyThread,
  defaultSociety,
  deleteSocietyCollection,
  deleteSocietyPost,
  leaveSociety,
  listBenefits,
  listSocietyCollections,
  listSocietyMembers,
  listSocietyMemberNames,
  listSocietyPosts,
  listSocietyThreads,
  massMessageSociety,
  requirePostAccess,
  requireSocietyCreator,
  sendSocietyMessage,
  setSocietyLiveGate,
  societyLiveState,
  societyMessages,
  societyMediaResponse,
  societyPageImage,
  societyState,
  societyViewerContext,
  togglePostLike,
  togglePostSave,
  updateSocietyCollection,
  updateSocietyPage,
  updateSocietyPost,
  updateSocietyTier,
  voteOnSocietyPoll
} from '@/lib/society';
import { manageSocietyMembership } from '@/lib/society-stripe';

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
    if (path.length === 0 || path[0] === 'state') {
      // How payments are set up is a platform setting: staff and the creator do not get it.
      const { paymentsSetup, ...state } = await societyState(request);
      return NextResponse.json({ ...state, ...(isPlatformAdmin(user) && paymentsSetup ? { paymentsSetup } : {}) }, { headers: { 'Cache-Control': 'no-store' } });
    }
    if (path[0] === 'page' && (path[1] === 'banner' || path[1] === 'avatar') && path.length === 2) {
      // Public front-page artwork (the banner and profile photo the creator uploaded).
      return societyMediaResponse(request, await societyPageImage(society.id, path[1]));
    }
    if (path[0] === 'posts') return NextResponse.json({ items: await listSocietyPosts(request, user, society.id) }, { headers: { 'Cache-Control': 'no-store' } });
    if (path[0] === 'collections') return NextResponse.json({ items: await listSocietyCollections(request, user, society.id) }, { headers: { 'Cache-Control': 'no-store' } });
    if (path[0] === 'threads') return NextResponse.json({ items: await listSocietyThreads(request, user, society.id) }, { headers: { 'Cache-Control': 'no-store' } });
    if (path[0] === 'live') return NextResponse.json(await societyLiveState(request, user, society.id), { headers: { 'Cache-Control': 'no-store' } });
    if (path[0] === 'benefits') {
      requireSocietyCreator(await societyViewerContext(request, user, society.id));
      return NextResponse.json({ items: await listBenefits(society.id) }, { headers: { 'Cache-Control': 'no-store' } });
    }
    if (path[0] === 'members' && path.length === 1) {
      requireSocietyCreator(await societyViewerContext(request, user, society.id));
      const platform = await platformStatus(request, user);
      return NextResponse.json({ platform, items: await (platform === 'verified' ? listSocietyMembers : listSocietyMemberNames)(society.id) }, { headers: { 'Cache-Control': 'no-store' } });
    }
    if (path[0] === 'messages' && path.length <= 2) {
      return NextResponse.json(await societyMessages(request, authRequired(user), society.id, path[1] ? id(path[1]) : undefined), { headers: { 'Cache-Control': 'no-store' } });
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
    if (path[0] === 'posts' && ['like', 'save', 'comments', 'vote'].includes(path[2])) {
      // Members act only on posts their level, or a purchase, opens to them.
      const member = authRequired(user);
      const postId = id(path[1]);
      await requirePostAccess(request, member, society.id, postId);
      if (path[2] === 'like') return NextResponse.json(await togglePostLike(member, postId));
      if (path[2] === 'save') return NextResponse.json(await togglePostSave(member, postId));
      const body = await readJson(request);
      if (path[2] === 'comments') return NextResponse.json(await addSocietyComment(member, postId, String(body.body || '')), { status: 201 });
      return NextResponse.json(await voteOnSocietyPoll(member, postId, id(String(body.optionId || ''))));
    }
    if (path[0] === 'collections' && path.length === 1) {
      requireSocietyCreator(viewer);
      return NextResponse.json(await createSocietyCollection(society.id, await readJson(request)), { status: 201 });
    }
    if (path[0] === 'membership' && path.length === 2) {
      const member = authRequired(user);
      if (path[1] === 'leave') return NextResponse.json(await leaveSociety(member, society.id));
      if (['change', 'cancel', 'resume'].includes(path[1])) {
        // The apps can cancel a membership, but nothing that charges for one (Apple 3.1.1).
        if (path[1] !== 'cancel' && isNativeAppShell(request)) throw new ApiError(NATIVE_MEMBERSHIP_MESSAGE, 403);
        const body = await readJson(request);
        try {
          return NextResponse.json(await manageSocietyMembership(member, { ...body, action: path[1] }));
        } catch (error) {
          if (error instanceof ApiError) throw error;
          throw new ApiError('Stripe could not make that change, so nothing changed and nothing was charged. Try again in a moment.', 502);
        }
      }
    }
    if (path[0] === 'messages' && path.length === 1) {
      return NextResponse.json(await sendSocietyMessage(request, authRequired(user), society.id, await readJson(request)), { status: 201 });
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
    if (path[0] === 'page' && path.length === 1) return NextResponse.json(await updateSocietyPage(requireSocietyCreator(viewer), society.id, await readJson(request)));
    if (path[0] === 'tiers' && path[1]) {
      requireSocietyCreator(viewer);
      return NextResponse.json(await updateSocietyTier(society.id, id(path[1]), await readJson(request)));
    }
    if (path[0] === 'collections' && path[1]) {
      requireSocietyCreator(viewer);
      return NextResponse.json(await updateSocietyCollection(society.id, id(path[1]), await readJson(request)));
    }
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
    if (path[0] === 'collections' && path[1]) {
      requireSocietyCreator(viewer);
      return NextResponse.json(await deleteSocietyCollection(society.id, id(path[1])));
    }
    return NextResponse.json({ detail: 'Society route not found.' }, { status: 404 });
  } catch (error) { return handleError(error); }
}
