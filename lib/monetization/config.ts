import { dbGet, dbRun } from "@/lib/db";
import type { UserRow } from "@/lib/auth";

/**
 * The shared account that the temporary DEV_AUTH_BYPASS signs every anonymous visitor into
 * (mirrors LOCAL_TEST_USER_EMAIL in lib/auth.ts). Real money must never land in a wallet everyone shares,
 * so coin purchases and gift sends refuse it. This does not change who can sign in.
 */
export const SHARED_BYPASS_EMAIL = "local-test-admin@sir.local";

export function isSharedBypassAccount(user: Pick<UserRow, "email"> | null | undefined) {
  return String(user?.email || "").trim().toLowerCase() === SHARED_BYPASS_EMAIL;
}

export const SHARED_ACCOUNT_MESSAGE = "Sign in with your own SIR account to buy coins or send gifts.";

function flag(value: string | undefined) {
  return ["1", "true", "yes", "on"].includes(String(value || "").trim().toLowerCase());
}

/** Coin purchases are real-money only: the live Stripe secret key is required. */
export function coinPurchasesEnabled() {
  return flag(process.env.COINS_ENABLED) && /^sk_live_/.test(String(process.env.STRIPE_SECRET_KEY || '').trim());
}

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const MAX_GIFT_QUANTITY = 99;
/** At most this many gift send requests per user in GIFT_RATE_WINDOW_MS (taps are batched client-side). */
export const GIFT_RATE_LIMIT = 8;
export const GIFT_RATE_WINDOW_MS = 5_000;
/** At most this many checkout sessions per user in CHECKOUT_RATE_WINDOW_MS. */
export const CHECKOUT_RATE_LIMIT = 5;
export const CHECKOUT_RATE_WINDOW_MS = 10 * 60_000;

const SHARE_KEY = "monetization.creator_share_bps";
const RECIPIENT_KEY = "monetization.gift_recipient_user_id";

async function readSetting(key: string) {
  const row = await dbGet<{ value: string }>("SELECT value FROM network_settings WHERE key=?", [key]);
  return row ? String(row.value) : null;
}

async function writeSetting(key: string, value: string) {
  await dbRun("INSERT INTO network_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", [key, value]);
}

/** The host's share of every gift, in basis points (10000 = 100%). The remainder is recorded as a platform fee. */
export async function creatorShareBps() {
  const parsed = Number(await readSetting(SHARE_KEY));
  return Number.isInteger(parsed) && parsed >= 0 && parsed <= 10_000 ? parsed : 10_000;
}

export async function setCreatorShareBps(value: number) {
  if (!Number.isInteger(value) || value < 0 || value > 10_000) throw new Error("Host share must be between 0 and 10000 basis points.");
  await writeSetting(SHARE_KEY, String(value));
}

/** Optional account that receives gifts when the broadcast host cannot be resolved from the go-live record. */
export async function giftRecipientFallback() {
  const parsed = Number(await readSetting(RECIPIENT_KEY));
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export async function setGiftRecipientFallback(userId: number | null) {
  await writeSetting(RECIPIENT_KEY, userId ? String(userId) : "");
}
