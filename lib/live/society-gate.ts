import "server-only";

import { currentUser, type UserRow } from "@/lib/auth";
import { dbAll, dbGet, type DbRow } from "@/lib/db";
import { getActiveLiveSession } from "@/lib/live/session";
import { LIVE_STREAM_STATE_ID } from "@/lib/live/types";
import { defaultSociety, isSocietyStaff, membershipKind, membershipsFor, societyViewerContext, tierForRank, type SocietyTier } from "@/lib/society";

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

/** A producer may run a show without a Society level of their own: only while it is their camera session, or their live. */
async function isHostingProducer(user: UserRow | null) {
  if (!user || String(user.role || "").toLowerCase() !== "producer") return false;
  const camera = await dbGet<{ id: string }>(
    "SELECT id FROM live_stream_state WHERE id=? AND publisher_user_id=? AND publisher_session_id IS NOT NULL AND publisher_session_expires_at>?",
    [LIVE_STREAM_STATE_ID, user.id, Date.now()],
  );
  return Boolean(camera) || Number((await getActiveLiveSession())?.hostUserId ?? 0) === Number(user.id);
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

/**
 * Same server decision for many persisted viewers at once, during publisher reconciliation: which of these accounts may
 * watch. One set of reads however many there are; one viewer at a time took longer than a camera waits for its answer.
 * A failed read is thrown, never an answer: the camera asks again, and closes everyone if that goes on too long.
 */
export async function societyLiveAccessForUsers(userIds: number[]): Promise<{ everyone: boolean; allowed: Set<number> }> {
  const gate = await dbGet<{ min_tier_rank: number }>("SELECT min_tier_rank FROM society_live_gate WHERE id=?", ["current"]);
  const minTierRank = requiredRank(gate?.min_tier_rank ?? 0);
  const ids = [...new Set(userIds)];
  if (minTierRank === 0 || !ids.length) return { everyone: minTierRank === 0, allowed: new Set(ids) };
  const marks = ids.map(() => "?").join(",");
  const society = await defaultSociety();
  const [users, memberships, guests] = await Promise.all([
    dbAll<UserRow>(`SELECT * FROM users WHERE id IN (${marks})`, ids),
    membershipsFor(ids, society.id),
    dbAll<{ user_id: number }>(
      `SELECT p.user_id
         FROM live_session_participants p
         JOIN live_sessions s ON s.id=p.session_id
        WHERE p.role=? AND p.status IN (?,?) AND s.status IN (?,?) AND p.user_id IN (${marks})`,
      ["guest", "admitted", "connected", "starting", "live", ...ids],
    ),
  ]);
  const membershipOf = new Map(memberships.map((row) => [Number(row.user_id), row]));
  const allowed = new Set(guests.map((row) => Number(row.user_id)));
  for (const user of users) {
    const id = Number(user.id);
    const membership = membershipOf.get(id);
    const rank = membershipKind(membership) === "paid" ? Number(membership?.tier_rank || 0) : 0;
    if (id === Number(society.owner) || isSocietyStaff(user) || (!cancellationExpired(membership) && rank >= minTierRank) || await isHostingProducer(user)) allowed.add(id);
  }
  return { everyone: false, allowed };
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

function cancellationExpired(membership: DbRow | null | undefined) {
  return Boolean(
    membership
    && Number(membership.cancel_at_period_end || 0)
    && Number(membership.current_period_end || 0) > 0
    && Number(membership.current_period_end) <= Math.floor(Date.now() / 1000),
  );
}

async function hasTier(request: Request, user: UserRow | null, minTierRank: number) {
  const society = await defaultSociety();
  const context = await societyViewerContext(request, user, society.id);
  return context.isCreator || (!cancellationExpired(context.membership) && context.realRank >= minTierRank);
}

async function hasLiveAccessForUser(request: Request, user: UserRow | null, minTierRank: number) {
  // The public mode must remain cheap for the frequently polled room endpoints.
  if (minTierRank === 0) return true;
  try {
    if (await hasTier(request, user, minTierRank)) return true;
    return await isAdmittedGuest(user?.id ?? null) || await isHostingProducer(user);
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
