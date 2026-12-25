import { dbGet, dbRun, ensureDatabaseSchema } from "@/lib/db";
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

export type StripeKeyMode = "live" | "test";

/** Which Stripe mode a secret key (sk_) or restricted key (rk_) belongs to; null when it is neither. */
export function stripeKeyMode(key: string): StripeKeyMode | null {
  const match = /^(?:sk|rk)_(live|test)_\S+$/.exec(key);
  return match ? (match[1] as StripeKeyMode) : null;
}

export function stripeSecretKey() {
  return String(process.env.STRIPE_SECRET_KEY || "").trim();
}

/**
 * The production deployment sells real coins and nothing else; every other deployment (Vercel previews, local
 * servers) runs Stripe in test mode only. Outside Vercel, COINS_ALLOW_LIVE=1 marks a self-hosted production server.
 */
export function isProductionDeployment() {
  const vercelEnv = String(process.env.VERCEL_ENV || "").trim();
  if (vercelEnv) return vercelEnv === "production";
  return flag(process.env.COINS_ALLOW_LIVE);
}

/** True when the configured key matches this deployment: a live key on production, a test key anywhere else. */
export function stripeKeyUsableHere() {
  const mode = stripeKeyMode(stripeSecretKey());
  return mode !== null && (mode === "live") === isProductionDeployment();
}

export type CoinSalesSetup = { enabled: boolean; mode: StripeKeyMode | null; problems: string[] };

/** Whether coins can be sold here and, for the owner, exactly what is missing. Never includes a key's value. */
export function coinSalesSetup(): CoinSalesSetup {
  const problems: string[] = [];
  const key = stripeSecretKey();
  const mode = stripeKeyMode(key);
  const production = isProductionDeployment();
  if (!flag(process.env.COINS_ENABLED)) problems.push("Coin sales are switched off. Set COINS_ENABLED=true to open them.");
  if (!key) problems.push("STRIPE_SECRET_KEY is not set.");
  else if (!mode) problems.push("STRIPE_SECRET_KEY is not a Stripe secret or restricted key (sk_live_, rk_live_, sk_test_ or rk_test_).");
  else if (mode === "live" && !production) {
    problems.push(process.env.VERCEL_ENV
      ? "This is a preview deployment, so the live Stripe key is not used here. Real coins are only sold on the production site; use a test key (sk_test_ or rk_test_) to try checkout here."
      : "Live Stripe keys only sell coins on the production site. Use a test key (sk_test_ or rk_test_) here, or set COINS_ALLOW_LIVE=1 on a self-hosted production server.");
  } else if (mode === "test" && production) {
    problems.push("The production site needs a live Stripe key (sk_live_ or rk_live_). With a test key, Stripe test cards would hand out real coins.");
  }
  const webhookSecret = String(process.env.STRIPE_WEBHOOK_SECRET || "").trim();
  if (!webhookSecret) problems.push("STRIPE_WEBHOOK_SECRET is not set, so payments could not be credited automatically.");
  else if (!webhookSecret.startsWith("whsec_")) problems.push("STRIPE_WEBHOOK_SECRET should be the webhook signing secret, which starts with whsec_.");
  return { enabled: problems.length === 0, mode, problems };
}

/** Shown to buyers while a test key is in use (previews and local servers), so nobody mistakes it for a real sale. */
export function coinTestMode() {
  const setup = coinSalesSetup();
  return setup.enabled && setup.mode === "test";
}

const PRODUCTION_DATABASE_KEY = "monetization.production_database";
let productionDatabaseKnown = false;

/**
 * Whether this database holds real wallets, whatever deployment is asking: the production site marked it, or a live
 * Stripe checkout was ever saved in it. Test payments must never credit coins here. Only a yes is remembered.
 */
export async function isProductionDatabase() {
  if (productionDatabaseKnown) return true;
  await ensureDatabaseSchema();
  productionDatabaseKnown = await readSetting(PRODUCTION_DATABASE_KEY) === "1"
    || Boolean(await dbGet("SELECT id FROM coin_purchases WHERE provider_session_id LIKE 'cs_live_%' LIMIT 1"));
  return productionDatabaseKnown;
}

/** The production site marks its database, so a preview or local server pointed at it knows what it is. */
export async function markProductionDatabase() {
  if (!isProductionDeployment() || await isProductionDatabase()) return;
  await writeSetting(PRODUCTION_DATABASE_KEY, "1");
  productionDatabaseKnown = true;
}

/** coinSalesSetup() plus the one check that needs the database: test payments and real wallets never mix. */
export async function coinSalesSetupHere(): Promise<CoinSalesSetup> {
  await markProductionDatabase();
  const setup = coinSalesSetup();
  if (isProductionDeployment() || !await isProductionDatabase()) return setup;
  return { ...setup, enabled: false, problems: [...setup.problems, "This server uses the production database, so test payments are refused here. Point DATABASE_URL at a separate database to try checkout."] };
}

/**
 * The emergency switch for gifts. Gifts are on unless GIFTS_ENABLED is set to anything other than 1, true, yes or on,
 * so a deployment that never set it keeps working and a mistyped value stops gifts instead of leaving them on.
 */
export function giftsEnabled() {
  return !String(process.env.GIFTS_ENABLED || "").trim() || flag(process.env.GIFTS_ENABLED);
}

export const GIFTS_CLOSED_MESSAGE = "Gifts are paused right now. No coins were spent.";
export const COINS_CLOSED_MESSAGE = "Coin purchases open soon. Coins already in your wallet still work for gifts.";
export const WALLET_ON_HOLD_MESSAGE = "Your wallet is on hold while a payment issue is reviewed. Coins can't be bought or spent until it is cleared.";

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
