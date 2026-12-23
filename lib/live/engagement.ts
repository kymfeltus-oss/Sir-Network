import { randomUUID } from "node:crypto";
import { dbAll, dbGet, dbRun } from "@/lib/db";
import { addLikes } from "@/lib/live/goal-store";
import { ACCEPTED_LIVE_REACTIONS, canonicalReaction } from "@/lib/live/reactions";
import { getActiveLiveSession, publishLiveEvent, LiveSessionError } from "@/lib/live/session";

/* The current reaction set plus the earlier keys older clients still send (lib/live/reactions.ts). */
export const LIVE_REACTIONS = ACCEPTED_LIVE_REACTIONS;
export type LiveReaction = (typeof LIVE_REACTIONS)[number];

/** Records one reaction. A heart is a like: it stands for `countValue` taps, which viewers send in batches. */
export async function recordLiveReaction(userId: number, value: unknown, requestIdValue: unknown, countValue?: unknown) {
  const session = await getActiveLiveSession();
  if (!session || !["starting", "live"].includes(session.status)) throw new LiveSessionError("Live reactions are unavailable while the broadcast is offline.", 409);
  const reaction = typeof value === "string" && LIVE_REACTIONS.includes(value.trim().toLowerCase() as LiveReaction)
    ? value.trim().toLowerCase() as LiveReaction
    : null;
  if (!reaction) throw new LiveSessionError("A supported live reaction is required.", 400);
  const rawClientRequestId = typeof requestIdValue === "string" && requestIdValue.trim().length > 0 && requestIdValue.length <= 160 ? requestIdValue.trim() : randomUUID();
  // The database keeps the idempotency key globally unique. Namespacing it by session preserves the
  // expected behavior when a browser reuses its request id after a later broadcast starts.
  const clientRequestId = `${session.id}:${rawClientRequestId}`;
  const existing = await dbGet<{ id: string; session_id: string; reaction: string }>("SELECT id,session_id,reaction FROM live_session_reactions WHERE client_request_id=?", [clientRequestId]);
  if (existing) return { accepted: false, duplicate: true, sessionId: session.id, reaction: String(existing.reaction || reaction) };
  const id = randomUUID();
  await dbRun("INSERT INTO live_session_reactions(id,session_id,user_id,reaction,client_request_id,created_at) VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING", [id, session.id, userId, reaction, clientRequestId, Date.now()]);
  const inserted = await dbGet<{ id: string }>("SELECT id FROM live_session_reactions WHERE id=?", [id]);
  if (!inserted) return { accepted: false, duplicate: true, sessionId: session.id, reaction };
  const likeCount = canonicalReaction(reaction) === "heart" ? await addLikes(session.id, countValue) : null;
  await publishLiveEvent(session.id, "live.reaction.created", userId, null, { reaction, clientRequestId });
  return { accepted: true, duplicate: false, sessionId: session.id, reaction, ...(likeCount === null ? {} : { likeCount }) };
}

/** Reactions sent in this broadcast since `sinceMs` (epoch milliseconds), oldest first, at most `limit`. */
export async function recentLiveReactions(sessionId: string, sinceMs: number, limit = 40): Promise<{ id: string; reaction: string; at: number }[]> {
  const rows = await dbAll<{ id: string; reaction: string; created_at: number | string }>(
    "SELECT id,reaction,created_at FROM live_session_reactions WHERE session_id=? AND created_at>? ORDER BY created_at DESC LIMIT ?",
    [sessionId, Math.max(0, Math.floor(sinceMs)), Math.max(1, Math.min(200, Math.floor(limit)))],
  );
  return rows.reverse().map((row) => ({ id: String(row.id), reaction: String(row.reaction), at: Number(row.created_at) }));
}
