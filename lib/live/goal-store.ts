import { dbGet, dbRun, type DbRow } from "@/lib/db";
import { CENTS_PER_COIN, EMPTY_LIVE_GAME, GOAL_MILESTONES, GOAL_TARGET_MAX_CENTS, GOAL_TARGET_MIN_CENTS, GOAL_TITLE_MAX, MAX_LIKES_PER_BATCH, normalizeLiveGame, type LiveGame } from "@/lib/live/goal";
import { onGiftMilestone } from "@/lib/live/motion";
import { getActiveLiveSession, LiveSessionError, publishLiveEvent } from "@/lib/live/session";

/* The gift goal, gifter spotlight and like counter of a broadcast, kept on its live_sessions row. Rows are read with
   SELECT * so that a database still waiting for these columns shows an empty goal instead of failing the live room. */

function gameFromRow(row: DbRow | null): LiveGame {
  if (!row) return EMPTY_LIVE_GAME;
  return normalizeLiveGame({
    goalTitle: row.goal_title,
    goalTargetCents: row.goal_target_cents,
    goalCurrentCents: row.goal_current_cents,
    topGifterName: row.top_gifter_name,
    topGifterCents: row.top_gifter_cents,
    latestGifterName: row.latest_gifter_name,
    latestGiftCents: row.latest_gift_cents,
    likeCount: row.like_count,
  });
}

function sessionRow(sessionId: string) {
  return dbGet<DbRow>("SELECT * FROM live_sessions WHERE id=?", [sessionId]);
}

export async function readLiveGame(sessionId: string): Promise<LiveGame> {
  return gameFromRow(await sessionRow(sessionId));
}

/** For the status poll: the game of whichever broadcast is on now. */
export async function readActiveLiveGame(): Promise<LiveGame> {
  return gameFromRow(await dbGet<DbRow>("SELECT * FROM live_sessions WHERE status IN (?,?) ORDER BY created_at DESC LIMIT 1", ["starting", "live"]));
}

/**
 * Counts a gift that has already been paid for. It runs after the wallet transaction and never throws, so the goal can
 * neither undo a gift nor hold up the wallet.
 */
export async function countGiftTowardGoal(sessionId: string, broadcastId: number, gift: { senderId: number; sender: string; coinsTotal: number }) {
  try {
    const row = await sessionRow(sessionId);
    if (!row || !("goal_current_cents" in row)) return;
    const cents = gift.coinsTotal * CENTS_PER_COIN;
    const total = await dbGet<{ coins: number | string }>("SELECT COALESCE(SUM(coins_total),0) AS coins FROM live_gift_events WHERE broadcast_id=? AND sender_user_id=?", [broadcastId, gift.senderId]);
    const senderCents = Number(total?.coins || 0) * CENTS_PER_COIN;
    const counted = await dbGet<DbRow>("UPDATE live_sessions SET goal_current_cents=goal_current_cents+CASE WHEN goal_target_cents>0 THEN ? ELSE 0 END,latest_gifter_name=?,latest_gift_cents=? WHERE id=? RETURNING goal_title,goal_target_cents,goal_current_cents", [cents, gift.sender, cents, sessionId]);
    await dbRun("UPDATE live_sessions SET top_gifter_name=?,top_gifter_cents=? WHERE id=? AND top_gifter_cents<?", [gift.sender, senderCents, sessionId, senderCents]);
    // Read from this gift's own update, so of two gifts at once only the one that crossed a mark celebrates it.
    const raised = Number(counted?.goal_current_cents), target = Number(counted?.goal_target_cents);
    const percent = target > 0 ? [...GOAL_MILESTONES].reverse().find((mark) => raised * 100 >= target * mark && (raised - cents) * 100 < target * mark) : undefined;
    if (percent) await onGiftMilestone(percent, String(counted?.goal_title || "Community gift goal"), gift.sender);
  } catch (error) {
    console.error("[live goal] a gift was not counted toward the goal:", error instanceof Error ? error.message : error);
  }
}

/** Adds a batch of likes and returns the new count, or null while the database has no counter yet. */
export async function addLikes(sessionId: string, value: unknown): Promise<number | null> {
  const likes = Number.isInteger(value) ? Math.max(1, Math.min(MAX_LIKES_PER_BATCH, Number(value))) : 1;
  const row = await sessionRow(sessionId);
  if (!row || !("like_count" in row)) return null;
  const updated = await dbGet<{ like_count: number | string }>("UPDATE live_sessions SET like_count=like_count+? WHERE id=? RETURNING like_count", [likes, sessionId]);
  return updated ? Number(updated.like_count) : null;
}

/**
 * The host's three controls. `update` saves the title and target and keeps what was raised, `next` starts a different
 * goal from $0, and `reset` puts the current goal back to $0. Gifts and wallets are never touched.
 */
export async function changeLiveGoal(actorUserId: number, input: Record<string, unknown>): Promise<LiveGame> {
  const session = await getActiveLiveSession();
  if (!session || !["starting", "live"].includes(session.status)) throw new LiveSessionError("Go live to set a gift goal.", 409);
  const row = await sessionRow(session.id);
  if (!row || !("goal_title" in row)) throw new LiveSessionError("The gift goal is not ready on this database yet.", 503);
  const current = gameFromRow(row);
  const action = input.action;
  if (action === "reset") {
    await dbRun("UPDATE live_sessions SET goal_current_cents=0 WHERE id=?", [session.id]);
  } else if (action === "update" || action === "next") {
    const title = typeof input.title === "string" ? input.title.trim() : "";
    const target = Number(input.targetCents);
    if (!title || title.length > GOAL_TITLE_MAX) throw new LiveSessionError(`Give the goal a title of up to ${GOAL_TITLE_MAX} characters.`, 400);
    if (!Number.isInteger(target) || target < GOAL_TARGET_MIN_CENTS || target > GOAL_TARGET_MAX_CENTS) throw new LiveSessionError("Set a target between $1 and $1,000,000.", 400);
    // Next goal clears the raised total, so an extra tap after saving must not wipe the goal that is running.
    if (action === "next" && title === current.goalTitle && target === current.goalTargetCents) throw new LiveSessionError("Type the next goal's title or target first.", 400);
    if (action === "update") await dbRun("UPDATE live_sessions SET goal_title=?,goal_target_cents=? WHERE id=?", [title, target, session.id]);
    else await dbRun("UPDATE live_sessions SET goal_title=?,goal_target_cents=?,goal_current_cents=0 WHERE id=?", [title, target, session.id]);
  } else {
    throw new LiveSessionError("Choose update, next or reset.", 400);
  }
  const game = await readLiveGame(session.id);
  await publishLiveEvent(session.id, "live.goal.changed", actorUserId, null, { action, goalTitle: game.goalTitle, goalTargetCents: game.goalTargetCents });
  return game;
}
