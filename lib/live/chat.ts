import { dbAll, dbBool, dbInsert, dbGet, dbRun, ensureDatabaseSchema } from "@/lib/db";
import { currentUser } from "@/lib/auth";
import { isObjectionable, OBJECTIONABLE_MESSAGE } from "@/lib/content-filter";
import { assertActiveLiveHost, getActiveLiveSession, getChatSettings, publishLiveEvent } from "@/lib/live/session";
import { hiddenAccount } from "@/lib/suspension";

export type LiveChatMessage = { id: number; author: string; body: string; createdAt: string; sessionId?: string; pinned?: boolean };

export type OwnerChatMessage = LiveChatMessage & { hidden: boolean; authorBlocked: boolean };

export async function readLiveChat(): Promise<LiveChatMessage[]> {
  const session = await getActiveLiveSession();
  if (!session || !["starting", "live"].includes(session.status)) return [];
  const rows = await dbAll<Record<string, unknown>>(
    `SELECT m.id,m.body,m.created,m.session_id,m.pinned,u.handle,u.name,m.created AS created_epoch
       FROM sir_live_chat_messages m LEFT JOIN users u ON u.id=m.user_id
      WHERE m.session_id=? AND m.hidden=false AND NOT ${hiddenAccount('m.user_id')} ORDER BY m.created DESC LIMIT 50`,
    [session.id],
  );
  return rows.reverse().map((row) => ({
    id: Number(row.id),
    author: String(row.handle || row.name || "Member"),
    body: String(row.body),
    createdAt: new Date(Number(row.created_epoch)).toISOString(),
    sessionId: String(row.session_id),
    pinned: row.pinned === true || row.pinned === 1 || row.pinned === "1",
  }));
}

/* The host pins at most one message per session (pinLiveChat unpins the rest). It is read on its own so it stays on
   screen after it scrolls out of the latest-50 window above. */
export async function readPinnedLiveChat(sessionId: string): Promise<LiveChatMessage | null> {
  const row = await dbGet<Record<string, unknown>>(
    `SELECT m.id,m.body,m.created,m.session_id,u.handle,u.name
       FROM sir_live_chat_messages m LEFT JOIN users u ON u.id=m.user_id
      WHERE m.session_id=? AND m.pinned=true AND m.hidden=false AND NOT ${hiddenAccount('m.user_id')} ORDER BY m.created DESC LIMIT 1`,
    [sessionId],
  );
  if (!row) return null;
  return { id: Number(row.id), author: String(row.handle || row.name || "Member"), body: String(row.body), createdAt: new Date(Number(row.created)).toISOString(), sessionId: String(row.session_id), pinned: true };
}

/** Leaves out messages from people this viewer has blocked. The chat itself is one snapshot shared by the whole room. */
export async function withoutBlockedAuthors(request: Request, messages: LiveChatMessage[]) {
  const user = messages.length ? await currentUser(request) : null;
  if (!user) return messages;
  const rows = await dbAll<{ author: string }>("SELECT COALESCE(NULLIF(u.handle,''),u.name) AS author FROM blocks b JOIN users u ON u.id=b.blocked_id WHERE b.user_id=?", [user.id]);
  const blocked = new Set(rows.map((row) => String(row.author)));
  return messages.filter((message) => !blocked.has(message.author));
}

export async function writeLiveChat(request: Request, body: unknown): Promise<{ status: number; result: unknown }> {
  const user = await currentUser(request);
  if (!user) return { status: 401, result: { error: "Sign in required to join live chat." } };
  const session = await getActiveLiveSession();
  if (!session || !["starting", "live"].includes(session.status)) return { status: 409, result: { error: "Live chat is unavailable while the broadcast is offline." } };
  const settings = await getChatSettings(session.id);
  if (!settings.enabled) return { status: 403, result: { error: "Chat is disabled for this live session." } };
  if (settings.readOnly) return { status: 403, result: { error: "Chat is currently read-only." } };
  if (await dbGet<{ user_id: number }>("SELECT user_id FROM live_chat_blocks WHERE user_id=?", [user.id])) return { status: 403, result: { error: "You can't chat in this live room." } };
  const value = body && typeof body === "object" ? (body as { body?: unknown }).body : null;
  const message = typeof value === "string" ? value.trim() : "";
  if (!message || message.length > 500) return { status: 400, result: { error: "Chat messages must contain 1–500 characters." } };
  if (isObjectionable(message)) return { status: 422, result: { error: OBJECTIONABLE_MESSAGE } };
  const normalized = message.toLowerCase();
  if (settings.blockedKeywords.some((keyword) => keyword && normalized.includes(keyword))) return { status: 422, result: { error: "That message contains a blocked word." } };
  if (settings.slowModeSeconds > 0) {
    const recent = await dbGet<{ id: number }>("SELECT id FROM sir_live_chat_messages WHERE session_id=? AND user_id=? AND created>? ORDER BY created DESC LIMIT 1", [session.id, user.id, Date.now() - settings.slowModeSeconds * 1000]);
    if (recent) return { status: 429, result: { error: `Slow mode is enabled. Try again in a moment.` } };
  }
  const created = Date.now();
  const id = await dbInsert("INSERT INTO sir_live_chat_messages(session_id,user_id,body,created) VALUES(?,?,?,?)", [session.id, user.id, message, created]);
  await publishLiveEvent(session.id, "live.chat.message", user.id, null, { id });
  return { status: 201, result: { id, message: { id, author: user.handle || user.name, body: message, createdAt: new Date(created).toISOString(), sessionId: session.id } } };
}

export async function readOwnerChat(): Promise<OwnerChatMessage[]> {
  await ensureDatabaseSchema();
  const rows = await dbAll<Record<string, unknown>>(
    `SELECT m.id,m.body,m.created,m.hidden,m.pinned,m.session_id,u.handle,u.name,b.user_id AS blocked_user
       FROM sir_live_chat_messages m
       JOIN live_sessions s ON s.id=m.session_id
       LEFT JOIN users u ON u.id=m.user_id
       LEFT JOIN live_chat_blocks b ON b.user_id=m.user_id
      WHERE s.status IN ('starting','live','ending')
        AND s.id=(SELECT id FROM live_sessions WHERE status IN ('starting','live','ending') ORDER BY created_at DESC LIMIT 1)
      ORDER BY m.created DESC LIMIT 100`,
  );
  return rows.map((row) => ({ id: Number(row.id), author: String(row.handle || row.name || "Member"), body: String(row.body), createdAt: new Date(Number(row.created)).toISOString(), sessionId: String(row.session_id), pinned: row.pinned === true || row.pinned === 1 || row.pinned === "1", hidden: row.hidden === true || row.hidden === 1 || row.hidden === "1", authorBlocked: row.blocked_user != null }));
}

export async function moderateLiveChat(actorEmail: string, id: number, hidden: boolean) {
  const { session, actor } = await assertActiveLiveHost(actorEmail);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error("A valid chat message id is required.");
  await dbRun("UPDATE sir_live_chat_messages SET hidden=?,moderated_by=?,moderated_at=? WHERE id=? AND session_id=?", [dbBool(hidden), actor.id, Date.now(), id, session.id]);
  await publishLiveEvent(session.id, hidden ? "live.chat.message_hidden" : "live.chat.message_restored", actor.id, null, { id });
}

/** Blocks (or unblocks) the author of a chat message from live chat in every broadcast. Blocking also hides
    everything they wrote in the current broadcast. */
export async function blockLiveChatAuthor(actorEmail: string, messageId: number, blocked: boolean) {
  const { session, actor } = await assertActiveLiveHost(actorEmail);
  if (!Number.isSafeInteger(messageId) || messageId <= 0) throw new Error("A valid chat message id is required.");
  const message = await dbGet<{ user_id: number | null }>("SELECT user_id FROM sir_live_chat_messages WHERE id=? AND session_id=?", [messageId, session.id]);
  if (!message || message.user_id == null) throw new Error("That chat message is unavailable.");
  const userId = Number(message.user_id);
  if (userId === Number(actor.id)) throw new Error("You can't block yourself.");
  if (blocked) {
    await dbRun("INSERT INTO live_chat_blocks(user_id,blocked_by,created) VALUES(?,?,?) ON CONFLICT(user_id) DO NOTHING", [userId, actor.id, Date.now()]);
    await dbRun("UPDATE sir_live_chat_messages SET hidden=?,moderated_by=?,moderated_at=? WHERE session_id=? AND user_id=?", [dbBool(true), actor.id, Date.now(), session.id, userId]);
  } else {
    await dbRun("DELETE FROM live_chat_blocks WHERE user_id=?", [userId]);
  }
  await publishLiveEvent(session.id, blocked ? "live.chat.user_blocked" : "live.chat.user_unblocked", actor.id, null, { messageId });
}

/** Pins one message to the top of live chat (only one pin at a time), or removes the pin. */
export async function pinLiveChat(actorEmail: string, id: number, pinned: boolean) {
  const { session, actor } = await assertActiveLiveHost(actorEmail);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error("A valid chat message id is required.");
  if (pinned) await dbRun("UPDATE sir_live_chat_messages SET pinned=? WHERE session_id=? AND id<>?", [dbBool(false), session.id, id]);
  await dbRun("UPDATE sir_live_chat_messages SET pinned=?,moderated_by=?,moderated_at=? WHERE id=? AND session_id=?", [dbBool(pinned), actor.id, Date.now(), id, session.id]);
  await publishLiveEvent(session.id, pinned ? "live.chat.message_pinned" : "live.chat.message_unpinned", actor.id, null, { id });
}
