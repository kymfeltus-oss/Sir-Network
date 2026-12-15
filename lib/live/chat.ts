import { dbAll, dbInsert, dbGet, dbRun } from "@/lib/db";
import { currentUser, type UserRow } from "@/lib/auth";
import { ensureLiveState } from "@/lib/live/state";

export type LiveChatMessage = { id: number; author: string; body: string; createdAt: string };

export type OwnerChatMessage = LiveChatMessage & { hidden: boolean };

export async function readLiveChat(): Promise<LiveChatMessage[]> {
  await ensureLiveState();
  const rows = await dbAll<Record<string, unknown>>(
    `SELECT m.id,m.body,m.created,u.handle,u.name,m.created AS created_epoch
       FROM sir_live_chat_messages m LEFT JOIN users u ON u.id=m.user_id
      WHERE m.hidden=false ORDER BY m.created DESC LIMIT 50`,
  );
  return rows.reverse().map((row) => ({
    id: Number(row.id),
    author: String(row.handle || row.name || "Member"),
    body: String(row.body),
    createdAt: new Date(Number(row.created_epoch)).toISOString(),
  }));
}

export async function writeLiveChat(request: Request, body: unknown): Promise<{ status: number; result: unknown }> {
  const user = await currentUser(request);
  if (!user) return { status: 401, result: { error: "Sign in required to join live chat." } };
  const state = await ensureLiveState();
  if (!state.is_live) return { status: 409, result: { error: "Live chat is unavailable while the broadcast is offline." } };
  const value = body && typeof body === "object" ? (body as { body?: unknown }).body : null;
  const message = typeof value === "string" ? value.trim() : "";
  if (!message || message.length > 500) return { status: 400, result: { error: "Chat messages must contain 1–500 characters." } };
  const id = await dbInsert("INSERT INTO sir_live_chat_messages(user_id,body,created) VALUES(?,?,?)", [user.id, message, Date.now()]);
  return { status: 201, result: { id, message: { id, author: user.handle || user.name, body: message, createdAt: new Date().toISOString() } } };
}

export async function readOwnerChat(): Promise<OwnerChatMessage[]> {
  await ensureLiveState();
  const rows = await dbAll<Record<string, unknown>>(
    `SELECT m.id,m.body,m.created,m.hidden,u.handle,u.name
       FROM sir_live_chat_messages m LEFT JOIN users u ON u.id=m.user_id
      ORDER BY m.created DESC LIMIT 100`,
  );
  return rows.map((row) => ({ id: Number(row.id), author: String(row.handle || row.name || "Member"), body: String(row.body), createdAt: new Date(Number(row.created)).toISOString(), hidden: row.hidden === true || row.hidden === 1 || row.hidden === "1" }));
}

export async function moderateLiveChat(id: number, hidden: boolean) {
  await ensureLiveState();
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error("A valid chat message id is required.");
  await dbRun("UPDATE sir_live_chat_messages SET hidden=? WHERE id=?", [hidden, id]);
}
