import "server-only";

import { currentUser, type UserRow } from "@/lib/auth";
import { dbGet } from "@/lib/db";
import { getActiveLiveSession } from "@/lib/live/session";
import { defaultSociety, societyViewerContext, tierForRank, type SocietyTier } from "@/lib/society";

export const SOCIETY_REQUIRED_CODE = "SOCIETY_REQUIRED";

export type SocietyLiveAccess = {
  allowed: boolean;
  minTierRank: number;
  requiredTier: SocietyTier;
};

function requiredRank(value: unknown) {
  const rank = Number(value);
  return Number.isInteger(rank) && rank >= 0 && rank <= 3 ? rank : 1;
}

async function isAdmittedGuest(userId: number | null) {
  if (!userId) return false;
  const row = await dbGet<{ id: string }>(
    `SELECT p.id
       FROM live_session_participants p
       JOIN live_sessions s ON s.id=p.session_id
      WHERE p.user_id=? AND p.role=? AND p.status IN (?,?) AND s.status IN (?,?)
      LIMIT 1`,
    [userId, "guest", "admitted", "connected", "starting", "live"],
  );
  return Boolean(row);
}

function access(allowed: boolean, minTierRank: number): SocietyLiveAccess {
  return { allowed, minTierRank, requiredTier: tierForRank(minTierRank) };
}

/**
 * The single server-side decision used by live playback and camera endpoints.
 * A missing/invalid gate is fail-closed for non-creators. `realRank` is used deliberately so
 * a non-creator's Society QA `viewAs` header/query cannot grant live access.
 */
export async function societyLiveAccess(request: Request): Promise<SocietyLiveAccess> {
  let minTierRank = 1;
  try {
    const gate = await dbGet<{ min_tier_rank: number }>("SELECT min_tier_rank FROM society_live_gate WHERE id=?", ["current"]);
    minTierRank = requiredRank(gate?.min_tier_rank ?? 0);
  } catch {
    try { return access(await hasLiveAccessForUser(request, await currentUser(request), minTierRank), minTierRank); }
    catch { return access(false, minTierRank); }
  }

  return access(await hasLiveAccessForUser(request, await currentUser(request), minTierRank), minTierRank);
}

/** Same server decision for a persisted viewer identity during publisher reconciliation. */
export async function societyLiveAccessForUser(request: Request, userId: number | null): Promise<SocietyLiveAccess> {
  let minTierRank = 1;
  try {
    const gate = await dbGet<{ min_tier_rank: number }>("SELECT min_tier_rank FROM society_live_gate WHERE id=?", ["current"]);
    minTierRank = requiredRank(gate?.min_tier_rank ?? 0);
  } catch {
    // A failed gate read is fail-closed for reconciliation too.
  }
  if (minTierRank === 0) return access(true, 0);
  try {
    const user = userId ? await dbGet<UserRow>("SELECT * FROM users WHERE id=?", [userId]) : null;
    return access(await hasLiveAccessForUser(request, user, minTierRank), minTierRank);
  } catch {
    return access(false, minTierRank);
  }
}

/**
 * The check before a signed-in member sends chat, a reaction or a gift: the same level that opens the video.
 * Returns the refusal to send back, or null. The account hosting the broadcast is always let in, whatever its level.
 */
export async function societySendRefusal(request: Request, userId: number): Promise<SocietyLiveAccess | null> {
  const gate = await societyLiveAccess(request);
  if (gate.allowed) return null;
  const session = await getActiveLiveSession();
  return session && Number(session.hostUserId) === Number(userId) ? null : gate;
}

/** Whether this viewer's membership covers a saved live published for `minTierRank` and up (0: everyone). */
export async function societyReplayAccess(request: Request, minTierRank: number) {
  if (minTierRank === 0) return true;
  try {
    return await hasTier(request, await currentUser(request), minTierRank);
  } catch {
    return false;
  }
}

async function hasTier(request: Request, user: UserRow | null, minTierRank: number) {
  const society = await defaultSociety();
  const context = await societyViewerContext(request, user, society.id);
  const cancellationExpired = Boolean(
    context.membership
    && Number(context.membership.cancel_at_period_end || 0)
    && Number(context.membership.current_period_end || 0) > 0
    && Number(context.membership.current_period_end) <= Math.floor(Date.now() / 1000),
  );
  return context.isCreator || (!cancellationExpired && context.realRank >= minTierRank);
}

async function hasLiveAccessForUser(request: Request, user: UserRow | null, minTierRank: number) {
  // The public mode must remain cheap for the frequently polled room endpoints.
  if (minTierRank === 0) return true;
  try {
    if (await hasTier(request, user, minTierRank)) return true;
    return await isAdmittedGuest(user?.id ?? null);
  } catch {
    // A failed membership/session lookup is a denial, never a public fallback.
    return false;
  }
}

export function societyRequiredBody(result: SocietyLiveAccess) {
  return {
    error: "Society membership is required for this live broadcast.",
    code: SOCIETY_REQUIRED_CODE,
    minTierRank: result.minTierRank,
    requiredTier: result.requiredTier,
  };
}

export function societyLockedBody(result: SocietyLiveAccess) {
  return {
    locked: true,
    code: SOCIETY_REQUIRED_CODE,
    minTierRank: result.minTierRank,
    requiredTier: result.requiredTier,
  };
}
