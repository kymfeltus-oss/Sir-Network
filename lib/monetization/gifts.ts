import { randomUUID } from "node:crypto";
import { ApiError } from "@/lib/http";
import { type UserRow } from "@/lib/auth";
import { dbAll, dbBool, dbGet, dbInsert, dbRun, dbTransaction, ensureDatabaseSchema, type DbRow } from "@/lib/db";
import { countGiftTowardGoal } from "@/lib/live/goal-store";
import { getActiveLiveSession, publishLiveEvent } from "@/lib/live/session";
import { broadcastIdForSession as getBroadcastIdForSession } from "./broadcasts";
import { giftArtFields } from "./giftArt";
import { ensureGiftCatalog as ensureCatalog, giftById as catalogGiftById, listGiftCatalog as readCatalog, type GiftCatalogItem } from "./catalog";
import {
  GIFT_RATE_LIMIT,
  GIFT_RATE_WINDOW_MS,
  GIFTS_CLOSED_MESSAGE,
  MAX_GIFT_QUANTITY,
  SHARED_ACCOUNT_MESSAGE,
  giftRecipientFallback,
  creatorShareBps,
  giftsEnabled,
  isSharedBypassAccount,
} from "./config";

export { broadcastIdForSession } from "./broadcasts";

export type GiftEvent = {
  id: number;
  broadcastId: number;
  senderId: number;
  sender: string;
  recipientId: number | null;
  giftId: string;
  giftName: string;
  coinCost: number;
  assetType: string;
  assetValue: string;
  fallbackEmoji: string;
  tier: string;
  animation: string;
  quantity: number;
  coinsTotal: number;
  creatorCoins: number;
  comboId: string;
  comboCount: number;
  clientRequestId: string;
  created: number;
  createdAt: string;
};

type GiftEventRow = DbRow & {
  id: number;
  broadcast_id: number;
  sender_user_id: number;
  recipient_user_id: number | null;
  gift_id: string;
  gift_name: string;
  coin_cost: number;
  asset_type: string;
  asset_value: string;
  fallback_emoji: string;
  tier: string;
  animation: string;
  quantity: number;
  coins_total: number;
  creator_coins: number;
  combo_id: string;
  combo_count: number;
  client_request_id: string;
  created: number;
  sender_handle?: string | null;
  sender_name?: string | null;
};

export async function ensureGiftCatalog() {
  return ensureCatalog();
}

export async function listGiftCatalog() {
  return readCatalog();
}

function eventOutput(row: GiftEventRow): GiftEvent {
  const created = Number(row.created);
  // Past events stored Unicode art; they are shown with the gift's bundled art (lib/monetization/giftArt.ts).
  const art = giftArtFields(String(row.gift_id), String(row.asset_type), String(row.asset_value));
  return {
    id: Number(row.id),
    broadcastId: Number(row.broadcast_id),
    senderId: Number(row.sender_user_id),
    sender: String(row.sender_handle || row.sender_name || "Viewer"),
    recipientId: row.recipient_user_id == null ? null : Number(row.recipient_user_id),
    giftId: String(row.gift_id),
    giftName: String(row.gift_name),
    coinCost: Number(row.coin_cost),
    assetType: art.assetType,
    assetValue: art.assetValue,
    fallbackEmoji: String(row.fallback_emoji),
    tier: String(row.tier),
    animation: String(row.animation),
    quantity: Number(row.quantity),
    coinsTotal: Number(row.coins_total),
    creatorCoins: Number(row.creator_coins),
    comboId: String(row.combo_id),
    comboCount: Number(row.combo_count),
    clientRequestId: String(row.client_request_id),
    created,
    createdAt: new Date(created).toISOString(),
  };
}

async function activeBroadcast() {
  const session = await getActiveLiveSession();
  if (!session || !["starting", "live"].includes(session.status)) {
    throw new ApiError("Gifts are available while the broadcast is live.", 409);
  }
  const id = await getBroadcastIdForSession(session, true);
  const row = id == null
    ? null
    : await dbGet<{ id: number; host_user_id: number | null; title: string; started_at: number }>("SELECT id,host_user_id,title,started_at FROM live_broadcasts WHERE id=?", [id]);
  if (!row) throw new ApiError("The live broadcast is not ready for gifts.", 503);
  return { session, broadcast: row };
}

async function giftById(giftId: string): Promise<GiftCatalogItem> {
  const gift = await catalogGiftById(giftId);
  if (!gift) throw new ApiError("That gift is unavailable.", 404);
  return gift;
}

async function readGiftEvent(id: number) {
  return dbGet<GiftEventRow>(
    `SELECT e.*,u.handle AS sender_handle,u.name AS sender_name
       FROM live_gift_events e LEFT JOIN users u ON u.id=e.sender_user_id
      WHERE e.id=?`,
    [id],
  );
}

/** The id the sender keeps for one gift, so a retry of it is never charged again. Without one the gift is refused. */
function requireRequestId(value: unknown) {
  const clean = typeof value === "string" ? value.trim() : "";
  if (!/^[A-Za-z0-9][A-Za-z0-9-]{7,99}$/.test(clean)) throw new ApiError("This gift is missing its request id, so it was not sent. Refresh the page and try again.", 400);
  return clean;
}

/** The gift already paid for with this id, or null. An id that belongs to a different gift is refused. */
async function giftAlreadySent(userId: number, idempotencyKey: string, giftId: string, quantity: number) {
  const row = await dbGet<GiftEventRow>("SELECT e.*,u.handle AS sender_handle,u.name AS sender_name FROM live_gift_events e LEFT JOIN users u ON u.id=e.sender_user_id WHERE e.idempotency_key=?", [idempotencyKey]);
  if (!row) return null;
  if (String(row.gift_id) !== giftId || Number(row.quantity) !== quantity) throw new ApiError("That request id was already used for another gift.", 409);
  return { event: eventOutput(row), balance: await readWalletBalance(userId), duplicate: true };
}

function cleanComboId(value: unknown) {
  if (typeof value !== "string") return randomUUID();
  const clean = value.trim();
  return clean && clean.length <= 100 ? clean : randomUUID();
}

export async function sendLiveGift(user: UserRow, input: Record<string, unknown>) {
  if (isSharedBypassAccount(user)) throw new ApiError(SHARED_ACCOUNT_MESSAGE, 403);
  if (!giftsEnabled()) throw new ApiError(GIFTS_CLOSED_MESSAGE, 503);
  const giftId = typeof input.giftId === "string" ? input.giftId.trim() : "";
  if (!giftId || giftId.length > 80) throw new ApiError("A valid gift is required.", 400);
  const quantity = Number.isInteger(input.quantity) ? Number(input.quantity) : 1;
  if (quantity < 1 || quantity > MAX_GIFT_QUANTITY) throw new ApiError(`Gift quantity must be between 1 and ${MAX_GIFT_QUANTITY}.`, 400);
  const clientRequestId = requireRequestId(input.clientRequestId);
  const idempotencyKey = `gift:${user.id}:${clientRequestId}`;
  await ensureGiftCatalog();
  // First of all, so the retry of a gift that went through gets its answer even if the show has ended since.
  const existing = await giftAlreadySent(user.id, idempotencyKey, giftId, quantity);
  if (existing) return existing;

  const { session, broadcast } = await activeBroadcast();
  const gift = await giftById(giftId);
  const comboId = cleanComboId(input.comboId);
  const comboCount = Number.isInteger(input.comboCount) ? Math.max(1, Math.min(99, Number(input.comboCount))) : quantity;
  const coinsTotal = Number(gift.coinCost) * quantity;
  const recentCutoff = Date.now() - GIFT_RATE_WINDOW_MS;
  const recent = await dbGet<{ count: number }>("SELECT COUNT(*) AS count FROM live_gift_events WHERE sender_user_id=? AND created>?", [user.id, recentCutoff]);
  if (Number(recent?.count || 0) >= GIFT_RATE_LIMIT) throw new ApiError("You are sending gifts too quickly. Please pause for a moment.", 429);

  const creatorUserId = broadcast.host_user_id ?? await giftRecipientFallback();
  // Refuse before any debit: without a recipient the creator share would be taken from the viewer and credited to no one.
  if (!creatorUserId) throw new ApiError("Gifts are unavailable for this broadcast right now. No coins were spent.", 503);
  const shareBps = await creatorShareBps();
  const creatorCoins = Math.floor(coinsTotal * shareBps / 10_000);
  const platformCoins = coinsTotal - creatorCoins;
  const result = await dbTransaction(async () => {
    const duplicate = await giftAlreadySent(user.id, idempotencyKey, giftId, quantity);
    if (duplicate) return duplicate;

    await dbRun("INSERT INTO coin_wallets(user_id,balance,frozen,lifetime_purchased,lifetime_spent,updated) VALUES(?,?,?,?,?,?) ON CONFLICT(user_id) DO NOTHING", [user.id, 0, dbBool(false), 0, 0, Date.now()]);
    const debited = await dbGet<{ balance: number }>("UPDATE coin_wallets SET balance=balance-?,lifetime_spent=lifetime_spent+?,updated=? WHERE user_id=? AND frozen=? AND balance>=? RETURNING balance", [coinsTotal, coinsTotal, Date.now(), user.id, dbBool(false), coinsTotal]);
    if (!debited) throw new ApiError("Not enough coins for that gift. Get more coins to keep the love going.", 402);

    const eventId = await dbInsert(
      "INSERT INTO live_gift_events(broadcast_id,sender_user_id,recipient_user_id,gift_id,gift_name,coin_cost,asset_type,asset_value,fallback_emoji,tier,animation,quantity,coins_total,creator_coins,combo_id,combo_count,client_request_id,idempotency_key,created) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      [broadcast.id, user.id, creatorUserId, gift.id, gift.name, gift.coinCost, gift.assetType, gift.assetValue, gift.fallbackEmoji, gift.tier, gift.animation, quantity, coinsTotal, creatorCoins, comboId, comboCount, clientRequestId, idempotencyKey, Date.now()],
    );
    await dbRun("INSERT INTO coin_ledger(user_id,account,delta,balance_after,kind,idempotency_key,purchase_id,gift_event_id,broadcast_id,memo,created) VALUES(?,?,?,?,?,?,?,?,?,?,?)", [user.id, "wallet", -coinsTotal, Number(debited.balance), "gift_sent", `${idempotencyKey}:debit`, null, eventId, broadcast.id, `${gift.name} gift`, Date.now()]);

    if (creatorUserId) {
      await dbRun("INSERT INTO creator_balances(user_id,earned_coins,lifetime_earned,updated) VALUES(?,?,?,?) ON CONFLICT(user_id) DO NOTHING", [creatorUserId, 0, 0, Date.now()]);
      await dbRun("UPDATE creator_balances SET earned_coins=earned_coins+?,lifetime_earned=lifetime_earned+?,updated=? WHERE user_id=?", [creatorCoins, creatorCoins, Date.now(), creatorUserId]);
      const creatorBalance = await dbGet<{ earned_coins: number }>("SELECT earned_coins FROM creator_balances WHERE user_id=?", [creatorUserId]);
      await dbRun("INSERT INTO coin_ledger(user_id,account,delta,balance_after,kind,idempotency_key,purchase_id,gift_event_id,broadcast_id,memo,created) VALUES(?,?,?,?,?,?,?,?,?,?,?)", [creatorUserId, "creator", creatorCoins, Number(creatorBalance?.earned_coins || creatorCoins), "gift_earned", `${idempotencyKey}:creator`, null, eventId, broadcast.id, `${gift.name} gift earnings`, Date.now()]);
    }

    await dbRun("INSERT INTO coin_platform(id,earned_coins,updated) VALUES(?,?,?) ON CONFLICT(id) DO NOTHING", ["main", 0, Date.now()]);
    await dbRun("UPDATE coin_platform SET earned_coins=earned_coins+?,updated=? WHERE id=?", [platformCoins, Date.now(), "main"]);
    const platformBalance = await dbGet<{ earned_coins: number }>("SELECT earned_coins FROM coin_platform WHERE id=?", ["main"]);
    await dbRun("INSERT INTO coin_ledger(user_id,account,delta,balance_after,kind,idempotency_key,purchase_id,gift_event_id,broadcast_id,memo,created) VALUES(?,?,?,?,?,?,?,?,?,?,?)", [null, "platform", platformCoins, Number(platformBalance?.earned_coins || platformCoins), "platform_fee", `${idempotencyKey}:platform`, null, eventId, broadcast.id, `${gift.name} platform share`, Date.now()]);

    const created = await readGiftEvent(eventId);
    if (!created) throw new Error("Gift event could not be read after creation.");
    return { event: eventOutput(created), balance: Number(debited.balance), duplicate: false };
  }).catch(async (error: unknown) => {
    // The same gift sent twice at one moment: this copy was undone, and the one that went through is the answer.
    const winner = await giftAlreadySent(user.id, idempotencyKey, giftId, quantity);
    if (winner) return winner;
    throw error;
  });

  if (!result.duplicate) {
    await countGiftTowardGoal(session.id, Number(broadcast.id), { senderId: Number(user.id), sender: result.event.sender, coinsTotal: result.event.coinsTotal });
    await publishLiveEvent(session.id, "live.gift.created", user.id, null, {
      giftId: result.event.giftId,
      giftName: result.event.giftName,
      fallbackEmoji: result.event.fallbackEmoji,
      animation: result.event.animation,
      quantity: result.event.quantity,
      coinsTotal: result.event.coinsTotal,
      comboId: result.event.comboId,
      comboCount: result.event.comboCount,
      eventId: result.event.id,
    });
  }
  return result;
}

async function readWalletBalance(userId: number) {
  const row = await dbGet<{ balance: number }>("SELECT balance FROM coin_wallets WHERE user_id=?", [userId]);
  return Number(row?.balance || 0);
}

export async function listLiveGifts() {
  const { broadcast } = await activeBroadcast();
  return recentGiftEvents(Number(broadcast.id), 50);
}

export async function recentGiftEvents(broadcastId: number, limit = 30): Promise<GiftEvent[]> {
  const rows = await dbAll<GiftEventRow>(
    `SELECT e.*,u.handle AS sender_handle,u.name AS sender_name
       FROM live_gift_events e LEFT JOIN users u ON u.id=e.sender_user_id
      WHERE e.broadcast_id=? ORDER BY e.id DESC LIMIT ?`,
    [broadcastId, Math.max(1, Math.min(100, Math.floor(limit)))],
  );
  return rows.reverse().map(eventOutput);
}

export async function broadcastTotals(broadcastId: number) {
  const row = await dbGet<{ coins: number | string; host_coins: number | string; gifts: number | string; supporters: number | string }>(
    `SELECT COALESCE(SUM(coins_total),0) AS coins,
            COALESCE(SUM(creator_coins),0) AS host_coins,
            COUNT(*) AS gifts,
            COUNT(DISTINCT sender_user_id) AS supporters
       FROM live_gift_events WHERE broadcast_id=?`,
    [broadcastId],
  );
  return {
    coins: Number(row?.coins || 0),
    hostCoins: Number(row?.host_coins || 0),
    gifts: Number(row?.gifts || 0),
    supporters: Number(row?.supporters || 0),
  };
}

export async function topSupporters(broadcastId: number, limit = 5) {
  const rows = await dbAll<{ sender: string | null; coins: number | string; gifts: number | string }>(
    `SELECT COALESCE(u.handle,u.name,'Viewer') AS sender,
            COALESCE(SUM(e.coins_total),0) AS coins,
            COALESCE(SUM(e.quantity),0) AS gifts
       FROM live_gift_events e LEFT JOIN users u ON u.id=e.sender_user_id
      WHERE e.broadcast_id=?
      GROUP BY e.sender_user_id,u.handle,u.name
      ORDER BY coins DESC,gifts DESC
      LIMIT ?`,
    [broadcastId, Math.max(1, Math.min(20, Math.floor(limit)))],
  );
  return rows.map((row) => ({ sender: String(row.sender || "Viewer"), coins: Number(row.coins || 0), gifts: Number(row.gifts || 0) }));
}

export async function liveMonetizationEarnings(userId: number) {
  await ensureDatabaseSchema();
  const balance = await dbGet<{ earned_coins: number; lifetime_earned: number }>("SELECT earned_coins,lifetime_earned FROM creator_balances WHERE user_id=?", [userId]);
  const session = await getActiveLiveSession();
  // "On air" figures come only from the active session's broadcast; with nothing live they are zero, never the
  // totals of some older broadcast row that was left open.
  const activeId = await getBroadcastIdForSession(session, false);
  const live = activeId == null
    ? null
    : await dbGet<{ coins: number; gifts: number }>("SELECT COALESCE(SUM(coins_total),0) AS coins,COUNT(*) AS gifts FROM live_gift_events WHERE broadcast_id=? AND recipient_user_id=?", [activeId, userId]);
  const top = await dbAll<{ gift_name: string; quantity: number; coins_total: number }>(
    "SELECT gift_name,SUM(quantity) AS quantity,SUM(coins_total) AS coins_total FROM live_gift_events WHERE recipient_user_id=? GROUP BY gift_id,gift_name ORDER BY coins_total DESC LIMIT 5",
    [userId],
  );
  return {
    earnedCoins: Number(balance?.earned_coins || 0),
    lifetimeEarnedCoins: Number(balance?.lifetime_earned || 0),
    liveCoins: Number(live?.coins || 0),
    liveGiftCount: Number(live?.gifts || 0),
    topGifts: top.map((row) => ({ name: String(row.gift_name), quantity: Number(row.quantity), coins: Number(row.coins_total) })),
  };
}

/* Earnings for the Production Cockpit: the active broadcast's host while live, otherwise the signed-in owner's own
   balance (so the panel never shows zeros for an owner who has earned coins just because nobody is live). */
export async function liveEarningsSummary(signedInUserId: number) {
  const session = await getActiveLiveSession();
  return liveMonetizationEarnings(session?.hostUserId ?? signedInUserId);
}
