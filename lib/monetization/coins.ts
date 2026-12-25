import Stripe from 'stripe';
import { dbAll, dbBool, dbGet, dbInsert, dbRun, dbTransaction, ensureDatabaseSchema, hasConfiguredProductionDatabase, type DbRow } from '@/lib/db';
import { now, type UserRow } from '@/lib/auth';
import { ApiError } from '@/lib/http';
import {
  CHECKOUT_RATE_LIMIT,
  CHECKOUT_RATE_WINDOW_MS,
  COINS_CLOSED_MESSAGE,
  SHARED_ACCOUNT_MESSAGE,
  SHARED_BYPASS_EMAIL,
  WALLET_ON_HOLD_MESSAGE,
  coinSalesSetupHere,
  coinTestMode,
  isProductionDatabase,
  isProductionDeployment,
  isSharedBypassAccount,
  markProductionDatabase,
  stripeKeyMode,
  stripeKeyUsableHere,
  stripeSecretKey
} from './config';
import { currentBroadcastId } from './broadcasts';

export type CoinBundleRow = DbRow & {
  id: string;
  name: string;
  coins: number;
  bonus_coins: number;
  price_cents: number;
  currency: string;
  sort_order: number;
  active: boolean | number;
};

type CoinPurchaseRow = DbRow & {
  id: number;
  user_id: number;
  bundle_id: string;
  coins: number;
  price_cents: number;
  currency: string;
  provider_session_id: string | null;
  provider_payment_intent: string | null;
  status: string;
  status_detail: string;
  created: number;
  fulfilled_at: number | null;
  reversed_coins: number | null;
  livemode?: boolean | number | null;
};

const DEFAULT_BUNDLES = [
  { id: 'starter', name: 'Starter', coins: 100, bonusCoins: 0, priceCents: 99, sortOrder: 10 },
  { id: 'popular', name: 'Popular', coins: 500, bonusCoins: 50, priceCents: 499, sortOrder: 20 },
  { id: 'fan', name: 'Fan', coins: 1000, bonusCoins: 150, priceCents: 999, sortOrder: 30 },
  { id: 'super-fan', name: 'Super fan', coins: 2500, bonusCoins: 500, priceCents: 2499, sortOrder: 40 },
  { id: 'patron', name: 'Patron', coins: 5000, bonusCoins: 1500, priceCents: 4999, sortOrder: 50 }
] as const;

/** Purchases whose coins reached the buyer's wallet (refunds and chargebacks take back from these). */
const CREDITED_STATUSES = ['paid', 'refunded', 'disputed'];

let stripeClient: { key: string; client: Stripe } | null = null;

function stripeFor(key: string) {
  if (stripeClient?.key !== key) stripeClient = { key, client: new Stripe(key) };
  return stripeClient.client;
}

/** Stripe for payments: only with a key that belongs to this deployment (live on production, test anywhere else). */
export function getStripe() {
  if (!stripeKeyUsableHere()) throw new ApiError(COINS_CLOSED_MESSAGE, 503);
  return stripeFor(stripeSecretKey());
}

function totalCoins(bundle: Pick<CoinBundleRow, 'coins' | 'bonus_coins'>) {
  return Number(bundle.coins) + Number(bundle.bonus_coins);
}

function bundleOutput(bundle: CoinBundleRow) {
  return {
    id: String(bundle.id),
    name: String(bundle.name),
    coins: Number(bundle.coins),
    bonusCoins: Number(bundle.bonus_coins),
    totalCoins: totalCoins(bundle),
    priceCents: Number(bundle.price_cents),
    currency: String(bundle.currency).toLowerCase(),
    sortOrder: Number(bundle.sort_order),
    active: Boolean(bundle.active)
  };
}

export async function ensureCoinBundles() {
  await ensureDatabaseSchema();
  const existing = await dbGet<{ count: number }>('SELECT COUNT(*) AS count FROM coin_bundles WHERE active=?', [dbBool(true)]);
  if (Number(existing?.count || 0) > 0) return;
  await dbTransaction(async () => {
    for (const bundle of DEFAULT_BUNDLES) {
      await dbRun(
        'INSERT INTO coin_bundles(id,name,coins,bonus_coins,price_cents,currency,sort_order,active,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING',
        [bundle.id, bundle.name, bundle.coins, bundle.bonusCoins, bundle.priceCents, 'usd', bundle.sortOrder, dbBool(true), now(), now()]
      );
    }
  });
}

export async function listCoinBundles() {
  await ensureCoinBundles();
  const rows = await dbAll<CoinBundleRow>('SELECT * FROM coin_bundles WHERE active=? ORDER BY sort_order ASC, id ASC', [dbBool(true)]);
  return rows.map(bundleOutput);
}

async function ensureWallet(userId: number) {
  await dbRun(
    'INSERT INTO coin_wallets(user_id,balance,frozen,lifetime_purchased,lifetime_spent,updated) VALUES(?,?,?,?,?,?) ON CONFLICT(user_id) DO NOTHING',
    [userId, 0, dbBool(false), 0, 0, now()]
  );
}

/** Production staff (the same rule as the owner pages): they also see what coin sales still need. */
function isStaff(user: UserRow) {
  return Boolean(user.admin) || ['admin', 'owner', 'producer'].includes(String(user.role || '').toLowerCase());
}

/** Ledger times are seconds for purchases and refunds but milliseconds for gifts; the wallet shows seconds. */
function seconds(value: number) {
  return value > 100_000_000_000 ? Math.floor(value / 1000) : value;
}

export async function walletForUser(user: UserRow) {
  await ensureDatabaseSchema();
  await ensureWallet(Number(user.id));
  const [wallet, ledger] = await Promise.all([
    dbGet<{ balance: number; frozen: boolean | number; lifetime_purchased: number; lifetime_spent: number }>('SELECT balance,frozen,lifetime_purchased,lifetime_spent FROM coin_wallets WHERE user_id=?', [user.id]),
    dbAll<{ id: number; delta: number; balance_after: number; kind: string; memo: string; created: number }>('SELECT id,delta,balance_after,kind,memo,created FROM coin_ledger WHERE user_id=? AND account=\'wallet\' ORDER BY id DESC LIMIT 20', [user.id])
  ]);
  const frozen = Boolean(wallet?.frozen);
  const sharedAccount = isSharedBypassAccount(user);
  const localTestAccount = sharedAccount && coinTestMode() && !isProductionDeployment();
  const setup = await coinSalesSetupHere();
  return {
    balance: Number(wallet?.balance || 0),
    frozen,
    lifetimePurchased: Number(wallet?.lifetime_purchased || 0),
    lifetimeSpent: Number(wallet?.lifetime_spent || 0),
    ledger: ledger.map(row => ({ ...row, id: Number(row.id), delta: Number(row.delta), balanceAfter: Number(row.balance_after), created: seconds(Number(row.created)) })),
    purchasesEnabled: setup.enabled,
    testMode: setup.enabled && setup.mode === 'test',
    canPurchase: (!sharedAccount || localTestAccount) && !frozen,
    purchaseMessage: sharedAccount && !localTestAccount ? SHARED_ACCOUNT_MESSAGE : frozen ? WALLET_ON_HOLD_MESSAGE : '',
    // Only staff see what is missing (never a key's value), so the owner can finish the setup from the wallet page.
    setup: isStaff(user) ? setup : undefined
  };
}

function checkoutBaseUrl(request: Request) {
  const configured = String(process.env.BASE_PUBLIC_URL || process.env.NEXT_PUBLIC_SITE_URL || '').trim();
  const candidate = configured || new URL(request.url).origin;
  try {
    const parsed = new URL(candidate);
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Invalid checkout base URL.');
    return parsed.origin;
  } catch {
    return new URL(request.url).origin;
  }
}

/* Where Stripe sends the buyer back after checkout. Only these in-app paths are accepted, never a URL or another
   path, so a checkout can't be turned into an off-site redirect. */
export const COIN_CHECKOUT_RETURN_PATHS = ['/wallet', '/live/stream'] as const;
export type CoinCheckoutReturnPath = (typeof COIN_CHECKOUT_RETURN_PATHS)[number];

export function coinCheckoutReturnPath(value: unknown): CoinCheckoutReturnPath {
  if (value == null || value === '') return '/wallet';
  const match = COIN_CHECKOUT_RETURN_PATHS.find((path) => path === value);
  if (!match) throw new ApiError(`returnTo must be one of ${COIN_CHECKOUT_RETURN_PATHS.join(', ')}.`, 400);
  return match;
}

function requireRealPurchaser(user: UserRow) {
  const sharedAccount = isSharedBypassAccount(user) || String(user.email).trim().toLowerCase() === SHARED_BYPASS_EMAIL;
  const localTestAccount = sharedAccount && coinTestMode() && !isProductionDeployment();
  if (sharedAccount && !localTestAccount) throw new ApiError(SHARED_ACCOUNT_MESSAGE, 403);
}

export async function createCoinCheckout(user: UserRow, request: Request, bundleId: string, broadcastId: number | null = null, returnTo: CoinCheckoutReturnPath = '/wallet') {
  requireRealPurchaser(user);
  if (!(await coinSalesSetupHere()).enabled) throw new ApiError(COINS_CLOSED_MESSAGE, 503);
  await ensureCoinBundles();
  await ensureWallet(Number(user.id));
  const wallet = await dbGet<{ frozen: boolean | number }>('SELECT frozen FROM coin_wallets WHERE user_id=?', [user.id]);
  if (Boolean(wallet?.frozen)) throw new ApiError(WALLET_ON_HOLD_MESSAGE, 403);
  const bundle = await dbGet<CoinBundleRow>('SELECT * FROM coin_bundles WHERE id=? AND active=?', [bundleId, dbBool(true)]);
  if (!bundle) throw new ApiError('That coin bundle is no longer available.', 404);
  if (Number(bundle.price_cents) < 50 || Number(bundle.price_cents) > 1_000_000) throw new ApiError('That coin bundle has an invalid price.', 409);

  const cutoff = now() - Math.ceil(CHECKOUT_RATE_WINDOW_MS / 1000);
  const recent = await dbGet<{ count: number }>('SELECT COUNT(*) AS count FROM coin_purchases WHERE user_id=? AND created>?', [user.id, cutoff]);
  if (Number(recent?.count || 0) >= CHECKOUT_RATE_LIMIT) throw new ApiError('Too many checkout attempts. Please try again shortly.', 429);

  const coins = totalCoins(bundle);
  const checkoutBroadcastId = broadcastId ?? await currentBroadcastId();
  const purchaseId = await dbInsert(
    'INSERT INTO coin_purchases(user_id,bundle_id,coins,price_cents,currency,broadcast_id,provider,status,status_detail,created) VALUES(?,?,?,?,?,?,?,?,?,?)',
    [user.id, bundle.id, coins, Number(bundle.price_cents), String(bundle.currency).toLowerCase(), checkoutBroadcastId, 'stripe', 'pending', '', now()]
  );
  const metadata = { purchaseId: String(purchaseId), userId: String(user.id), bundleId: String(bundle.id) };
  const productName = `${bundle.name} · ${coins.toLocaleString()} COINS`;

  try {
    const session = await getStripe().checkout.sessions.create({
      mode: 'payment',
      line_items: [{
        price_data: {
          currency: String(bundle.currency).toLowerCase(),
          product_data: { name: productName, description: `${Number(bundle.coins).toLocaleString()} coins${Number(bundle.bonus_coins) ? ` + ${Number(bundle.bonus_coins).toLocaleString()} bonus` : ''}` },
          unit_amount: Number(bundle.price_cents)
        },
        quantity: 1
      }],
      client_reference_id: `${user.id}:${purchaseId}`,
      customer_email: String(user.email),
      metadata,
      // The same ids on the payment itself, so refunds and chargebacks in the Stripe dashboard name the purchase.
      payment_intent_data: { description: `SIR. NETWORK coins: ${productName}`, metadata },
      success_url: `${checkoutBaseUrl(request)}${returnTo}?coins=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${checkoutBaseUrl(request)}${returnTo}?coins=cancelled`
    }, { idempotencyKey: `coin-checkout:${purchaseId}` });
    if (!session.url) throw new Error('Stripe did not return a checkout URL.');
    await dbRun('UPDATE coin_purchases SET provider_session_id=?,status_detail=? WHERE id=?', [session.id, 'Checkout session created.', purchaseId]);
    await recordLivemode(purchaseId, session.livemode);
    return { purchaseId, sessionId: session.id, url: session.url, bundle: bundleOutput(bundle) };
  } catch (error) {
    await dbRun('UPDATE coin_purchases SET status=?,status_detail=? WHERE id=? AND status=?', ['review', 'Checkout session could not be created.', purchaseId, 'pending']).catch(() => undefined);
    if (error instanceof ApiError) throw error;
    throw new ApiError('Coin checkout could not be started. No charge was made.', 502);
  }
}

function sessionPurchaseId(session: Stripe.Checkout.Session) {
  const value = String(session.metadata?.purchaseId || '').trim();
  if (!/^\d+$/.test(value)) throw new ApiError('Stripe checkout metadata is incomplete.', 400);
  return Number(value);
}

function paymentIntentId(value: string | { id: string } | null | undefined) {
  if (!value) return null;
  return typeof value === 'string' ? value : value.id;
}

/** Keeps Stripe's live/test mark. A database still waiting for the column keeps working without it. */
async function recordLivemode(purchaseId: number, livemode: boolean) {
  const row = await dbGet<CoinPurchaseRow>('SELECT * FROM coin_purchases WHERE id=?', [purchaseId]);
  if (row && 'livemode' in row && row.livemode == null) await dbRun('UPDATE coin_purchases SET livemode=? WHERE id=?', [dbBool(livemode), purchaseId]);
}

/** Row locks: SQLite runs one transaction at a time, PostgreSQL has to be asked. */
const forUpdate = () => hasConfiguredProductionDatabase() ? ' FOR UPDATE' : '';

/**
 * One payment is handled at a time, so a refund and the credit it belongs to can never miss each other. It locks the
 * payment, not a row, because a dispute can arrive before the purchase knows its payment. Always the first lock taken.
 */
async function lockPayment(paymentIntent: string | null) {
  if (paymentIntent && hasConfiguredProductionDatabase()) await dbRun('SELECT pg_advisory_xact_lock(hashtext(?))', [`sir.coins.payment.${paymentIntent}`]);
}

type Reversal = { reason: 'refund' | 'chargeback'; full: boolean };

/* A refund or dispute that no purchase could be found for yet is kept next to the webhook events, under its payment. */
const reversalKey = (paymentIntent: string) => `reversed-payment:${paymentIntent}`;

async function keepUnmatchedReversal(paymentIntent: string, { reason, full }: Reversal) {
  const type = reason === 'chargeback' ? 'chargeback' : full ? 'refund' : 'partial-refund';
  await dbRun("INSERT INTO payment_webhook_events(id,provider,type,received) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET type=CASE WHEN payment_webhook_events.type='chargeback' THEN payment_webhook_events.type ELSE excluded.type END", [reversalKey(paymentIntent), 'stripe', type, now()]);
}

async function keptReversal(paymentIntent: string | null): Promise<Reversal | null> {
  const row = paymentIntent ? await dbGet<{ type: string }>('SELECT type FROM payment_webhook_events WHERE id=?', [reversalKey(paymentIntent)]) : null;
  return row ? { reason: row.type === 'chargeback' ? 'chargeback' : 'refund', full: row.type !== 'partial-refund' } : null;
}

/**
 * Asks Stripe whether a paid checkout was refunded or disputed since: the checkout itself keeps saying "paid". If Stripe
 * can't say (it is unreachable, or a restricted key may not read payments) the buyer still gets their coins, and the
 * refund's own webhook takes them back.
 */
async function reversalAtStripe(paymentIntent: string | null): Promise<Reversal | null> {
  if (!paymentIntent || !stripeKeyUsableHere()) return null;
  try {
    const payment = await getStripe().paymentIntents.retrieve(paymentIntent, { expand: ['latest_charge'] }, { timeout: 5000, maxNetworkRetries: 0 });
    const charge = payment.latest_charge;
    if (!charge || typeof charge === 'string') return null;
    if (charge.disputed) return { reason: 'chargeback', full: true };
    return Number(charge.amount_refunded) > 0 ? { reason: 'refund', full: charge.refunded } : null;
  } catch (error) {
    console.warn('[coins] Stripe could not confirm that a payment was not refunded:', (error as { code?: string }).code || 'unknown');
    return null;
  }
}

/** Closes a purchase whose money already went back before its coins were added. No coins are credited for it. */
async function closeReversedPurchase(purchase: CoinPurchaseRow, paymentIntent: string | null, { reason, full }: Reversal) {
  const status = reason === 'chargeback' ? 'disputed' : full ? 'refunded' : 'review';
  const what = reason === 'chargeback' ? 'Chargeback opened' : full ? 'Refunded in full' : 'Partly refunded';
  await dbRun('UPDATE coin_purchases SET status=?,status_detail=?,provider_payment_intent=COALESCE(provider_payment_intent,?),reversed_coins=? WHERE id=?',
    [status, `${what} before any coins were added, so none were credited.`, paymentIntent, full ? Number(purchase.coins) : Number(purchase.reversed_coins || 0), purchase.id]);
  return status;
}

async function readWalletBalance(userId: number) {
  await ensureWallet(userId);
  const wallet = await dbGet<{ balance: number }>('SELECT balance FROM coin_wallets WHERE user_id=?', [userId]);
  return Number(wallet?.balance || 0);
}

/** Records a Stripe event id inside the current transaction; false when it was already processed (a replay). */
async function firstDelivery(event: Stripe.Event | null) {
  if (!event) return true;
  const inserted = await dbGet<{ id: string }>(
    'INSERT INTO payment_webhook_events(id,provider,type,received) VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING RETURNING id',
    [event.id, 'stripe', event.type, now()]
  );
  return Boolean(inserted);
}

export async function fulfillCoinCheckout(session: Stripe.Checkout.Session, event: Stripe.Event | null = null) {
  await ensureDatabaseSchema();
  const purchaseId = sessionPurchaseId(session);
  if (!session.livemode && (isProductionDeployment() || await isProductionDatabase())) throw new ApiError('A Stripe test payment cannot add coins to the production database.', 403);
  const paymentIntent = paymentIntentId(session.payment_intent);
  const waiting = session.payment_status === 'paid' && await dbGet("SELECT id FROM coin_purchases WHERE id=? AND status IN ('pending','expired','failed')", [purchaseId]);
  const atStripe = waiting ? await reversalAtStripe(paymentIntent) : null;
  return dbTransaction(async () => {
    await lockPayment(paymentIntent);
    if (!await firstDelivery(event)) {
      const existing = await dbGet<CoinPurchaseRow>('SELECT * FROM coin_purchases WHERE id=?', [purchaseId]);
      return { status: existing?.status || 'processed', balance: existing ? await readWalletBalance(Number(existing.user_id)) : 0, purchaseId, duplicate: true };
    }

    const purchase = await dbGet<CoinPurchaseRow>(`SELECT * FROM coin_purchases WHERE id=?${forUpdate()}`, [purchaseId]);
    if (!purchase) throw new ApiError('Coin purchase not found.', 404);
    if (purchase.status === 'paid') return { status: 'paid', balance: await readWalletBalance(Number(purchase.user_id)), purchaseId };
    if (session.payment_status !== 'paid') return { status: purchase.status, balance: await readWalletBalance(Number(purchase.user_id)), purchaseId };

    const amountMatches = Number(session.amount_total) === Number(purchase.price_cents);
    const currencyMatches = String(session.currency || '').toLowerCase() === String(purchase.currency || '').toLowerCase();
    if (!amountMatches || !currencyMatches) {
      await dbRun('UPDATE coin_purchases SET status=?,status_detail=?,provider_payment_intent=? WHERE id=?', ['review', 'Stripe amount or currency did not match the stored purchase.', paymentIntentId(session.payment_intent), purchaseId]);
      return { status: 'review', balance: await readWalletBalance(Number(purchase.user_id)), purchaseId };
    }
    if (!['pending', 'expired', 'failed'].includes(String(purchase.status))) return { status: purchase.status, balance: await readWalletBalance(Number(purchase.user_id)), purchaseId };

    const reversal = await keptReversal(paymentIntent) || atStripe;
    if (reversal) return { status: await closeReversedPurchase(purchase, paymentIntent, reversal), balance: await readWalletBalance(Number(purchase.user_id)), purchaseId };

    await recordLivemode(purchaseId, session.livemode);
    const updated = await dbGet<CoinPurchaseRow>(
      'UPDATE coin_purchases SET status=?,status_detail=?,provider_payment_intent=?,fulfilled_at=? WHERE id=? AND status IN (\'pending\',\'expired\',\'failed\') RETURNING *',
      ['paid', 'Coins credited.', paymentIntentId(session.payment_intent), now(), purchaseId]
    );
    if (!updated) return { status: 'paid', balance: await readWalletBalance(Number(purchase.user_id)), purchaseId };

    await ensureWallet(Number(updated.user_id));
    await dbRun('UPDATE coin_wallets SET balance=balance+?,lifetime_purchased=lifetime_purchased+?,updated=? WHERE user_id=?', [Number(updated.coins), Number(updated.coins), now(), updated.user_id]);
    const balance = await readWalletBalance(Number(updated.user_id));
    await dbRun(
      'INSERT INTO coin_ledger(user_id,account,delta,balance_after,kind,idempotency_key,purchase_id,memo,created) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(idempotency_key) DO NOTHING',
      [updated.user_id, 'wallet', Number(updated.coins), balance, 'purchase', `purchase:${purchaseId}:credit`, purchaseId, 'Stripe coin purchase', now()]
    );
    return { status: 'paid', balance, purchaseId };
  });
}

/** Closes a purchase that will not be paid: the checkout expired, or a delayed payment method (a bank debit) failed. */
async function closeUnpaidCheckout(session: Stripe.Checkout.Session, event: Stripe.Event | null, status: 'expired' | 'failed', detail: string) {
  await ensureDatabaseSchema();
  const purchaseId = sessionPurchaseId(session);
  return dbTransaction(async () => {
    if (!await firstDelivery(event)) return { status: 'processed', purchaseId, duplicate: true };
    await dbRun('UPDATE coin_purchases SET status=?,status_detail=? WHERE id=? AND status=?', [status, detail, purchaseId, 'pending']);
    const purchase = await dbGet<CoinPurchaseRow>('SELECT * FROM coin_purchases WHERE id=?', [purchaseId]);
    return { status: purchase?.status || status, purchaseId };
  });
}

export async function expireCoinCheckout(session: Stripe.Checkout.Session, event: Stripe.Event | null = null) {
  return closeUnpaidCheckout(session, event, 'expired', 'Stripe checkout expired before payment.');
}

/**
 * Takes coins back from a refunded or charged-back purchase. `target` is the total coins that should now be gone for
 * this purchase (all of them, or the refunded share); only the part not taken back before is removed, so repeated and
 * partial refunds never take twice. Coins the buyer already spent cannot be taken back from the wallet: it is put on
 * hold and the purchase shows in the owner's review list. After a chargeback the gifts they paid for are reversed too.
 */
async function reverseCoinPurchase(paymentIntent: string | null, event: Stripe.Event, reason: 'refund' | 'chargeback', full: boolean, targetFor: (purchase: CoinPurchaseRow) => number, charge: Stripe.Charge | null = null) {
  await ensureDatabaseSchema();
  if (!paymentIntent) return { status: 'ignored', reason: 'no payment intent' };
  return dbTransaction(async () => {
    await lockPayment(paymentIntent);
    const purchase = await dbGet<CoinPurchaseRow>(`SELECT * FROM coin_purchases WHERE provider_payment_intent=?${forUpdate()}`, [paymentIntent])
      || await purchaseNamedByCharge(charge);
    if (!purchase) {
      // Another Stripe product on the same account, or a coin purchase whose payment has not been reported yet. Kept, so
      // that if the payment turns up later no coins are added for it (fulfillCoinCheckout).
      await keepUnmatchedReversal(paymentIntent, { reason, full });
      return { status: 'ignored', reason: 'not a known coin purchase' };
    }
    if (!await firstDelivery(event)) return { status: 'processed', purchaseId: Number(purchase.id), duplicate: true };
    if (['pending', 'expired', 'failed'].includes(String(purchase.status))) {
      return { status: await closeReversedPurchase(purchase, paymentIntent, { reason, full }), purchaseId: Number(purchase.id), removed: 0, shortfall: 0, frozen: false };
    }

    const coins = Number(purchase.coins);
    const target = Math.max(0, Math.min(coins, Math.floor(targetFor(purchase))));
    const before = Number(purchase.reversed_coins || 0);
    const credited = CREDITED_STATUSES.includes(String(purchase.status)) && purchase.fulfilled_at != null;
    const owed = credited ? Math.max(0, target - before) : 0;
    const userId = Number(purchase.user_id);
    await ensureWallet(userId);
    // Held until the end, so a gift being sent at this moment is either finished and counted below, or waits.
    const wallet = await dbGet<{ balance: number }>(`SELECT balance FROM coin_wallets WHERE user_id=?${forUpdate()}`, [userId]);
    // Take what is left in the wallet, never below zero.
    const removed = Math.min(Number(wallet?.balance || 0), owed);
    if (owed > 0) {
      await dbRun('UPDATE coin_wallets SET balance=balance-?,lifetime_purchased=CASE WHEN lifetime_purchased>=? THEN lifetime_purchased-? ELSE 0 END,updated=? WHERE user_id=?', [removed, owed, owed, now(), userId]);
    }
    if (removed > 0) {
      await dbRun(
        'INSERT INTO coin_ledger(user_id,account,delta,balance_after,kind,idempotency_key,purchase_id,memo,created) VALUES(?,?,?,?,?,?,?,?,?)',
        [userId, 'wallet', -removed, Number(wallet?.balance || 0) - removed, 'refund_reversal', `purchase:${purchase.id}:reversal:${target}`, purchase.id, reason === 'refund' ? 'Coins removed after a refund' : 'Coins removed after a chargeback', now()]
      );
    }
    const shortfall = owed - removed;
    if (shortfall > 0) await dbRun('UPDATE coin_wallets SET frozen=?,updated=? WHERE user_id=?', [dbBool(true), now(), userId]);
    const fromGifts = reason === 'chargeback' && credited ? await reverseGiftEarnings(purchase, target) : 0;

    const fullyRefunded = target >= coins;
    const status = reason === 'chargeback' ? 'disputed' : fullyRefunded ? 'refunded' : String(purchase.status);
    const what = reason === 'chargeback' ? 'Chargeback opened' : fullyRefunded ? 'Refunded in full' : 'Partly refunded';
    const detail = !credited
      ? `${what}. No coins had been credited for this purchase.`
      : owed === 0
        ? `${what}. The coins for it had already been removed.`
        : shortfall > 0
          ? `${what}. ${removed.toLocaleString()} coins removed; ${shortfall.toLocaleString()} had already been spent, so the wallet is on hold for review.`
          : `${what}. ${removed.toLocaleString()} coins removed from the wallet.`;
    const gifts = fromGifts > 0 ? ` ${fromGifts.toLocaleString()} coins of gift earnings were taken back.` : '';
    await dbRun('UPDATE coin_purchases SET status=?,status_detail=?,reversed_coins=? WHERE id=?', [status, detail + gifts, Math.max(before, target), purchase.id]);
    return { status, purchaseId: Number(purchase.id), removed, shortfall, frozen: shortfall > 0, fromGifts };
  });
}

/**
 * The purchase a refunded charge names, for a refund that comes before the payment was reported. Every coin payment
 * carries these ids, but other products share the Stripe account, so buyer, bundle and price must all agree.
 */
async function purchaseNamedByCharge(charge: Stripe.Charge | null) {
  const { purchaseId, userId, bundleId } = charge?.metadata ?? {};
  if (!charge || !/^\d{1,15}$/.test(String(purchaseId || ''))) return null;
  const purchase = await dbGet<CoinPurchaseRow>(`SELECT * FROM coin_purchases WHERE id=? AND provider_payment_intent IS NULL${forUpdate()}`, [Number(purchaseId)]);
  const matches = purchase
    && String(purchase.user_id) === userId
    && String(purchase.bundle_id) === bundleId
    && Number(purchase.price_cents) === Number(charge.amount)
    && String(purchase.currency).toLowerCase() === String(charge.currency).toLowerCase();
  return matches ? purchase : null;
}

/**
 * After a chargeback, takes back what the buyer's gifts earned with coins that are no longer paid for: the part of the
 * purchase that was not still in the wallet. Coins are not numbered, so it goes through the gifts sent since the
 * purchase, newest first. The host and the platform each give back their own share; the ledger records every step, and
 * is what keeps one gift from being reversed twice. The gifts themselves stay in the show's history.
 */
async function reverseGiftEarnings(purchase: CoinPurchaseRow, target: number) {
  const recovered = await dbGet<{ coins: number | string }>("SELECT COALESCE(SUM(-delta),0) AS coins FROM coin_ledger WHERE purchase_id=? AND kind IN ('refund_reversal','gift_reversal')", [purchase.id]);
  let left = target - Number(recovered?.coins || 0);
  if (left <= 0) return 0;
  const gifts = await dbAll<{ id: number; broadcast_id: number; recipient_user_id: number | null; gift_name: string; coins_total: number; creator_coins: number; taken: number | string; creator_taken: number | string }>(
    `SELECT g.id,g.broadcast_id,g.recipient_user_id,g.gift_name,g.coins_total,g.creator_coins,
            COALESCE((SELECT SUM(-l.delta) FROM coin_ledger l WHERE l.gift_event_id=g.id AND l.kind='gift_reversal'),0) AS taken,
            COALESCE((SELECT SUM(-l.delta) FROM coin_ledger l WHERE l.gift_event_id=g.id AND l.kind='gift_reversal' AND l.account='creator'),0) AS creator_taken
       FROM live_gift_events g WHERE g.sender_user_id=? AND g.created>=? ORDER BY g.id DESC`,
    [purchase.user_id, Number(purchase.fulfilled_at) * 1000]
  );
  const parts: { gift: (typeof gifts)[number]; host: number; platform: number }[] = [];
  for (const gift of gifts) {
    if (left <= 0) break;
    const taken = Number(gift.taken);
    const take = Math.min(left, Number(gift.coins_total) - taken);
    if (take <= 0) continue;
    const host = gift.recipient_user_id == null ? 0 : Math.max(0, Math.floor(Number(gift.creator_coins) * (taken + take) / Number(gift.coins_total)) - Number(gift.creator_taken));
    parts.push({ gift, host, platform: take - host });
    left -= take;
  }

  const entry = 'INSERT INTO coin_ledger(user_id,account,delta,balance_after,kind,idempotency_key,purchase_id,gift_event_id,broadcast_id,memo,created) VALUES(?,?,?,?,?,?,?,?,?,?,?)';
  let total = 0;
  // Hosts in id order and the platform last, the order gifts use, so two transactions never wait for each other.
  for (const { gift, host } of [...parts].sort((a, b) => Number(a.gift.recipient_user_id) - Number(b.gift.recipient_user_id))) {
    if (host <= 0) continue;
    const balance = await dbGet<{ earned_coins: number }>(`SELECT earned_coins FROM creator_balances WHERE user_id=?${forUpdate()}`, [gift.recipient_user_id]);
    const earned = Number(balance?.earned_coins || 0);
    const amount = Math.min(host, earned);
    if (amount <= 0) continue;
    await dbRun('UPDATE creator_balances SET earned_coins=earned_coins-?,lifetime_earned=CASE WHEN lifetime_earned>=? THEN lifetime_earned-? ELSE 0 END,updated=? WHERE user_id=?', [amount, amount, amount, now(), gift.recipient_user_id]);
    await dbRun(entry, [gift.recipient_user_id, 'creator', -amount, earned - amount, 'gift_reversal', `purchase:${purchase.id}:gift:${gift.id}:creator:${Number(gift.creator_taken)}`, purchase.id, gift.id, gift.broadcast_id, `${gift.gift_name} gift reversed after a chargeback`, now()]);
    total += amount;
  }
  for (const { gift, platform } of parts) {
    if (platform <= 0) continue;
    const balance = await dbGet<{ earned_coins: number }>("UPDATE coin_platform SET earned_coins=earned_coins-?,updated=? WHERE id='main' RETURNING earned_coins", [platform, now()]);
    if (!balance) continue;
    await dbRun(entry, [null, 'platform', -platform, Number(balance.earned_coins), 'gift_reversal', `purchase:${purchase.id}:gift:${gift.id}:platform:${Number(gift.taken) - Number(gift.creator_taken)}`, purchase.id, gift.id, gift.broadcast_id, `${gift.gift_name} platform share reversed after a chargeback`, now()]);
    total += platform;
  }
  return total;
}

/** A chargeback was decided. Coins are not restored automatically: the owner decides in the review list. */
async function closeChargeback(dispute: Stripe.Dispute, event: Stripe.Event) {
  await ensureDatabaseSchema();
  const paymentIntent = paymentIntentId(dispute.payment_intent);
  if (!paymentIntent) return { status: 'ignored', reason: 'no payment intent' };
  return dbTransaction(async () => {
    await lockPayment(paymentIntent);
    const purchase = await dbGet<CoinPurchaseRow>(`SELECT * FROM coin_purchases WHERE provider_payment_intent=?${forUpdate()}`, [paymentIntent]);
    if (!purchase) return { status: 'ignored', reason: 'not a coin purchase' };
    if (!await firstDelivery(event)) return { status: 'processed', purchaseId: Number(purchase.id), duplicate: true };
    const outcome = dispute.status === 'won' ? 'Chargeback closed in your favour' : dispute.status === 'lost' ? 'Chargeback lost' : `Chargeback closed (${dispute.status})`;
    await dbRun('UPDATE coin_purchases SET status_detail=? WHERE id=?', [`${outcome}. Nothing was given back; restore them yourself if you want to.`, purchase.id]);
    return { status: String(purchase.status), purchaseId: Number(purchase.id) };
  });
}

/** Closes checkouts still open for an account that is being deleted, so coins cannot be bought for it afterwards. */
export async function closeOpenCoinCheckouts(userId: number) {
  const open = await dbAll<{ provider_session_id: string }>("SELECT provider_session_id FROM coin_purchases WHERE user_id=? AND status='pending' AND provider_session_id IS NOT NULL AND created>?", [userId, now() - 2 * 86400]);
  for (const row of open) {
    // Already paid or closed is fine: the purchase record is kept either way.
    try { await getStripe().checkout.sessions.expire(row.provider_session_id); } catch (error) { console.warn('[coins] an open checkout was not closed:', (error as { code?: string }).code || 'unknown'); }
  }
}

export async function getCoinCheckoutStatus(user: UserRow, sessionId: string) {
  await ensureDatabaseSchema();
  const purchase = await dbGet<CoinPurchaseRow>('SELECT * FROM coin_purchases WHERE provider_session_id=? AND user_id=?', [sessionId, user.id]);
  if (!purchase) throw new ApiError('Coin purchase not found.', 404);
  if (purchase.status === 'pending' && stripeKeyUsableHere()) {
    try {
      const session = await getStripe().checkout.sessions.retrieve(sessionId);
      if (session.payment_status === 'paid') await fulfillCoinCheckout(session);
      else if (session.status === 'expired') await expireCoinCheckout(session);
    } catch (error) {
      // Stripe unreachable for a moment: the webhook still credits the coins, and the page asks again shortly.
      if (error instanceof ApiError) throw error;
    }
  }
  const current = await dbGet<CoinPurchaseRow>('SELECT * FROM coin_purchases WHERE id=?', [purchase.id]);
  return { purchaseId: purchase.id, status: current?.status || purchase.status, balance: await readWalletBalance(Number(user.id)), coins: Number(current?.coins || purchase.coins), priceCents: Number(current?.price_cents || purchase.price_cents) };
}

/** Checkout sessions from other Stripe products on the same account carry no coin purchase id and are left alone. */
function isCoinSession(session: Stripe.Checkout.Session) {
  return /^\d+$/.test(String(session.metadata?.purchaseId || '').trim());
}

export async function handleStripeCoinWebhook(request: Request) {
  const secret = String(process.env.STRIPE_WEBHOOK_SECRET || '').trim();
  if (!secret) throw new ApiError('Stripe webhook signing is not configured.', 503);
  const signature = request.headers.get('stripe-signature');
  if (!signature) throw new ApiError('Stripe webhook signature is required.', 400);
  const body = await request.text();
  let event: Stripe.Event;
  // Checking a signature makes no API call, so any configured key (or none) can build the client for it.
  try { event = stripeFor(stripeSecretKey() || 'sk_test_signature_check_only').webhooks.constructEvent(body, signature, secret); }
  catch { throw new ApiError('Invalid Stripe webhook signature.', 400); }

  // Production only acts on real payments, and previews and local servers only on test payments.
  if (Boolean(event.livemode) !== isProductionDeployment()) return { status: 'ignored', reason: event.livemode ? 'live event outside production' : 'test event on production' };

  if (event.livemode) await markProductionDatabase();
  // A preview or local server pointed at the production database: refused loudly, so the wrong setup is noticed.
  else if (await isProductionDatabase()) throw new ApiError('This server uses the production database, so Stripe test events are refused.', 403);

  switch (event.type) {
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded': {
      const session = event.data.object as Stripe.Checkout.Session;
      return isCoinSession(session) ? fulfillCoinCheckout(session, event) : { status: 'ignored', reason: 'not a coin checkout' };
    }
    case 'checkout.session.expired': {
      const session = event.data.object as Stripe.Checkout.Session;
      return isCoinSession(session) ? expireCoinCheckout(session, event) : { status: 'ignored', reason: 'not a coin checkout' };
    }
    case 'checkout.session.async_payment_failed': {
      const session = event.data.object as Stripe.Checkout.Session;
      return isCoinSession(session) ? closeUnpaidCheckout(session, event, 'failed', 'The delayed payment failed, so no coins were added.') : { status: 'ignored', reason: 'not a coin checkout' };
    }
    case 'charge.refunded': {
      const charge = event.data.object as Stripe.Charge;
      const amount = Number(charge.amount || 0);
      const refunded = Number(charge.amount_refunded || 0);
      const full = charge.refunded || (amount > 0 && refunded >= amount);
      return reverseCoinPurchase(paymentIntentId(charge.payment_intent), event, 'refund', full, purchase =>
        full ? Number(purchase.coins) : amount > 0 ? Number(purchase.coins) * refunded / amount : 0, charge);
    }
    case 'charge.dispute.created': {
      const dispute = event.data.object as Stripe.Dispute;
      return reverseCoinPurchase(paymentIntentId(dispute.payment_intent), event, 'chargeback', true, purchase => Number(purchase.coins));
    }
    case 'charge.dispute.closed':
      return closeChargeback(event.data.object as Stripe.Dispute, event);
    default:
      return { status: 'ignored', eventType: event.type };
  }
}

/** Owner check that the key works and can use Checkout, without creating anything in Stripe. */
export async function checkStripeConnection() {
  const mode = stripeKeyMode(stripeSecretKey());
  if (!stripeKeyUsableHere()) return { ok: false, message: 'The Stripe key does not match this deployment, so it was not tried. See the list above.' };
  try {
    await getStripe().checkout.sessions.list({ limit: 1 });
    return { ok: true, message: `Stripe accepted the ${mode} key and it can use Checkout.` };
  } catch (error) {
    const failure = error as { type?: string; statusCode?: number };
    if (failure.type === 'StripeAuthenticationError' || failure.statusCode === 401) return { ok: false, message: 'Stripe rejected the key. Check STRIPE_SECRET_KEY.' };
    if (failure.type === 'StripePermissionError' || failure.statusCode === 403) return { ok: false, message: 'This restricted key cannot use Checkout. In Stripe, give it write access to Checkout Sessions.' };
    return { ok: false, message: 'Stripe could not be reached just now. Try again in a minute.' };
  }
}

/** Coin sales for the Production Cockpit: setup, totals, and the purchases and wallets that need a decision. */
export async function coinSalesOverview(request: Request) {
  await ensureDatabaseSchema();
  const setup = await coinSalesSetupHere();
  const since = now() - 30 * 86_400;
  const [totals, review, frozen, recent, lastEvent] = await Promise.all([
    dbGet<DbRow>(
      `SELECT COALESCE(SUM(CASE WHEN fulfilled_at IS NOT NULL THEN price_cents ELSE 0 END),0) AS gross,
              COUNT(CASE WHEN fulfilled_at IS NOT NULL THEN 1 END) AS sales,
              COALESCE(SUM(CASE WHEN fulfilled_at IS NOT NULL AND created>? THEN price_cents ELSE 0 END),0) AS recent_gross,
              COUNT(CASE WHEN status='refunded' THEN 1 END) AS refunded,
              COUNT(CASE WHEN status='disputed' THEN 1 END) AS disputed
         FROM coin_purchases`, [since]),
    dbAll<DbRow>(
      `SELECT p.id,p.coins,p.price_cents,p.currency,p.status,p.status_detail,p.created,p.reversed_coins,p.user_id,u.handle,u.name,w.frozen
         FROM coin_purchases p JOIN users u ON u.id=p.user_id LEFT JOIN coin_wallets w ON w.user_id=p.user_id
        WHERE p.status IN ('review','refunded','disputed') OR (p.status='paid' AND p.reversed_coins>0)
        ORDER BY p.id DESC LIMIT 25`),
    dbAll<DbRow>('SELECT w.user_id,w.balance,u.handle,u.name FROM coin_wallets w JOIN users u ON u.id=w.user_id WHERE w.frozen=? ORDER BY w.updated DESC LIMIT 25', [dbBool(true)]),
    dbAll<DbRow>('SELECT p.id,p.coins,p.price_cents,p.currency,p.status,p.created,u.handle,u.name FROM coin_purchases p JOIN users u ON u.id=p.user_id WHERE p.fulfilled_at IS NOT NULL ORDER BY p.id DESC LIMIT 10'),
    dbGet<{ at: number | null }>('SELECT MAX(received) AS at FROM payment_webhook_events WHERE provider=?', ['stripe'])
  ]);
  const purchase = (row: DbRow) => ({ id: Number(row.id), coins: Number(row.coins), priceCents: Number(row.price_cents), currency: String(row.currency), status: String(row.status), created: Number(row.created), buyer: { id: Number(row.user_id || 0), handle: String(row.handle || ''), name: String(row.name || '') } });
  return {
    setup: { ...setup, production: isProductionDeployment(), webhookUrl: `${checkoutBaseUrl(request)}/api/coins/webhook`, lastEventAt: lastEvent?.at ? Number(lastEvent.at) : null },
    totals: { grossCents: Number(totals?.gross || 0), sales: Number(totals?.sales || 0), last30Cents: Number(totals?.recent_gross || 0), refunded: Number(totals?.refunded || 0), disputed: Number(totals?.disputed || 0) },
    review: review.map(row => ({ ...purchase(row), detail: String(row.status_detail || ''), reversedCoins: Number(row.reversed_coins || 0), walletFrozen: Boolean(row.frozen) })),
    frozenWallets: frozen.map(row => ({ userId: Number(row.user_id), handle: String(row.handle), name: String(row.name), balance: Number(row.balance) })),
    recent: recent.map(purchase)
  };
}

/** Owner decision after reviewing a refund or chargeback: the wallet can buy and spend coins again. */
export async function releaseWalletHold(userId: number) {
  await ensureDatabaseSchema();
  const updated = await dbGet<{ user_id: number }>('UPDATE coin_wallets SET frozen=?,updated=? WHERE user_id=? RETURNING user_id', [dbBool(false), now(), userId]);
  if (!updated) throw new ApiError('That wallet was not found.', 404);
  return { userId, frozen: false };
}
