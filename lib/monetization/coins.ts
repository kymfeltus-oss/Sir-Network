import Stripe from 'stripe';
import { dbAll, dbBool, dbGet, dbInsert, dbRun, dbTransaction, ensureDatabaseSchema, type DbRow } from '@/lib/db';
import { now, type UserRow } from '@/lib/auth';
import { ApiError } from '@/lib/http';
import {
  CHECKOUT_RATE_LIMIT,
  CHECKOUT_RATE_WINDOW_MS,
  SHARED_ACCOUNT_MESSAGE,
  SHARED_BYPASS_EMAIL,
  coinPurchasesEnabled,
  isSharedBypassAccount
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
};

const DEFAULT_BUNDLES = [
  { id: 'starter', name: 'Starter', coins: 100, bonusCoins: 0, priceCents: 99, sortOrder: 10 },
  { id: 'popular', name: 'Popular', coins: 500, bonusCoins: 50, priceCents: 499, sortOrder: 20 },
  { id: 'fan', name: 'Fan', coins: 1000, bonusCoins: 150, priceCents: 999, sortOrder: 30 },
  { id: 'super-fan', name: 'Super fan', coins: 2500, bonusCoins: 500, priceCents: 2499, sortOrder: 40 },
  { id: 'patron', name: 'Patron', coins: 5000, bonusCoins: 1500, priceCents: 4999, sortOrder: 50 }
] as const;

let stripeClient: Stripe | null = null;

function stripeSecret() {
  const value = String(process.env.STRIPE_SECRET_KEY || '').trim();
  if (!/^sk_live_/.test(value)) throw new ApiError('Live coin checkout requires a Stripe sk_live_ secret key.', 503);
  return value;
}

export function getStripe() {
  stripeClient ??= new Stripe(stripeSecret());
  return stripeClient;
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

export async function walletForUser(user: UserRow) {
  await ensureDatabaseSchema();
  await ensureWallet(Number(user.id));
  const [wallet, ledger] = await Promise.all([
    dbGet<{ balance: number; frozen: boolean | number; lifetime_purchased: number; lifetime_spent: number }>('SELECT balance,frozen,lifetime_purchased,lifetime_spent FROM coin_wallets WHERE user_id=?', [user.id]),
    dbAll<{ id: number; delta: number; balance_after: number; kind: string; memo: string; created: number }>('SELECT id,delta,balance_after,kind,memo,created FROM coin_ledger WHERE user_id=? AND account=\'wallet\' ORDER BY id DESC LIMIT 20', [user.id])
  ]);
  return {
    balance: Number(wallet?.balance || 0),
    frozen: Boolean(wallet?.frozen),
    lifetimePurchased: Number(wallet?.lifetime_purchased || 0),
    lifetimeSpent: Number(wallet?.lifetime_spent || 0),
    ledger: ledger.map(row => ({ ...row, id: Number(row.id), delta: Number(row.delta), balanceAfter: Number(row.balance_after), created: Number(row.created) })),
    purchasesEnabled: coinPurchasesEnabled(),
    canPurchase: !isSharedBypassAccount(user),
    purchaseMessage: isSharedBypassAccount(user) ? SHARED_ACCOUNT_MESSAGE : ''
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
  if (isSharedBypassAccount(user) || String(user.email).trim().toLowerCase() === SHARED_BYPASS_EMAIL) throw new ApiError(SHARED_ACCOUNT_MESSAGE, 403);
}

export async function createCoinCheckout(user: UserRow, request: Request, bundleId: string, broadcastId: number | null = null, returnTo: CoinCheckoutReturnPath = '/wallet') {
  requireRealPurchaser(user);
  if (!coinPurchasesEnabled()) throw new ApiError('Coin purchases are not enabled yet. Configure COINS_ENABLED and Stripe first.', 503);
  await ensureCoinBundles();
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

  try {
    const session = await getStripe().checkout.sessions.create({
      mode: 'payment',
      line_items: [{
        price_data: {
          currency: String(bundle.currency).toLowerCase(),
          product_data: { name: `${bundle.name} · ${coins.toLocaleString()} COINS`, description: `${Number(bundle.coins).toLocaleString()} coins${Number(bundle.bonus_coins) ? ` + ${Number(bundle.bonus_coins).toLocaleString()} bonus` : ''}` },
          unit_amount: Number(bundle.price_cents)
        },
        quantity: 1
      }],
      client_reference_id: `${user.id}:${purchaseId}`,
      customer_email: String(user.email),
      metadata: { purchaseId: String(purchaseId), userId: String(user.id), bundleId: String(bundle.id) },
      success_url: `${checkoutBaseUrl(request)}${returnTo}?coins=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${checkoutBaseUrl(request)}${returnTo}?coins=cancelled`
    }, { idempotencyKey: `coin-checkout:${purchaseId}` });
    if (!session.url) throw new Error('Stripe did not return a checkout URL.');
    await dbRun('UPDATE coin_purchases SET provider_session_id=?,status_detail=? WHERE id=?', [session.id, 'Checkout session created.', purchaseId]);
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

async function readWalletBalance(userId: number) {
  await ensureWallet(userId);
  const wallet = await dbGet<{ balance: number }>('SELECT balance FROM coin_wallets WHERE user_id=?', [userId]);
  return Number(wallet?.balance || 0);
}

export async function fulfillCoinCheckout(session: Stripe.Checkout.Session, event: Stripe.Event | null = null) {
  await ensureDatabaseSchema();
  const purchaseId = sessionPurchaseId(session);
  return dbTransaction(async () => {
    if (event) {
      const inserted = await dbGet<{ id: string }>(
        'INSERT INTO payment_webhook_events(id,provider,type,received) VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING RETURNING id',
        [event.id, 'stripe', event.type, now()]
      );
      if (!inserted) {
        const existing = await dbGet<CoinPurchaseRow>('SELECT * FROM coin_purchases WHERE id=?', [purchaseId]);
        return { status: existing?.status || 'processed', balance: existing ? await readWalletBalance(Number(existing.user_id)) : 0, purchaseId, duplicate: true };
      }
    }

    const purchase = await dbGet<CoinPurchaseRow>('SELECT * FROM coin_purchases WHERE id=?', [purchaseId]);
    if (!purchase) throw new ApiError('Coin purchase not found.', 404);
    if (purchase.status === 'paid') return { status: 'paid', balance: await readWalletBalance(Number(purchase.user_id)), purchaseId };
    if (session.payment_status !== 'paid') return { status: purchase.status, balance: await readWalletBalance(Number(purchase.user_id)), purchaseId };

    const amountMatches = Number(session.amount_total) === Number(purchase.price_cents);
    const currencyMatches = String(session.currency || '').toLowerCase() === String(purchase.currency || '').toLowerCase();
    if (!amountMatches || !currencyMatches) {
      await dbRun('UPDATE coin_purchases SET status=?,status_detail=? WHERE id=?', ['review', 'Stripe amount or currency did not match the stored purchase.', purchaseId]);
      return { status: 'review', balance: await readWalletBalance(Number(purchase.user_id)), purchaseId };
    }
    if (!['pending', 'expired'].includes(String(purchase.status))) return { status: purchase.status, balance: await readWalletBalance(Number(purchase.user_id)), purchaseId };

    const paymentIntent = typeof session.payment_intent === 'string' ? session.payment_intent : null;
    const updated = await dbGet<CoinPurchaseRow>(
      'UPDATE coin_purchases SET status=?,status_detail=?,provider_payment_intent=?,fulfilled_at=? WHERE id=? AND status IN (\'pending\',\'expired\') RETURNING *',
      ['paid', 'Coins credited.', paymentIntent, now(), purchaseId]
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

export async function expireCoinCheckout(session: Stripe.Checkout.Session, event: Stripe.Event | null = null) {
  await ensureDatabaseSchema();
  const purchaseId = sessionPurchaseId(session);
  return dbTransaction(async () => {
    if (event) {
      const inserted = await dbGet<{ id: string }>(
        'INSERT INTO payment_webhook_events(id,provider,type,received) VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING RETURNING id',
        [event.id, 'stripe', event.type, now()]
      );
      if (!inserted) return { status: 'processed', purchaseId, duplicate: true };
    }
    await dbRun('UPDATE coin_purchases SET status=?,status_detail=? WHERE id=? AND status=?', ['expired', 'Stripe checkout expired before payment.', purchaseId, 'pending']);
    const purchase = await dbGet<CoinPurchaseRow>('SELECT * FROM coin_purchases WHERE id=?', [purchaseId]);
    return { status: purchase?.status || 'expired', purchaseId };
  });
}

export async function getCoinCheckoutStatus(user: UserRow, sessionId: string) {
  await ensureDatabaseSchema();
  const purchase = await dbGet<CoinPurchaseRow>('SELECT * FROM coin_purchases WHERE provider_session_id=? AND user_id=?', [sessionId, user.id]);
  if (!purchase) throw new ApiError('Coin purchase not found.', 404);
  if (purchase.status === 'pending' && coinPurchasesEnabled()) {
    const session = await getStripe().checkout.sessions.retrieve(sessionId);
    if (session.payment_status === 'paid') await fulfillCoinCheckout(session);
    else if (session.status === 'expired') await expireCoinCheckout(session);
  }
  const current = await dbGet<CoinPurchaseRow>('SELECT * FROM coin_purchases WHERE id=?', [purchase.id]);
  return { purchaseId: purchase.id, status: current?.status || purchase.status, balance: await readWalletBalance(Number(user.id)), coins: Number(current?.coins || purchase.coins), priceCents: Number(current?.price_cents || purchase.price_cents) };
}

export async function handleStripeCoinWebhook(request: Request) {
  const secret = String(process.env.STRIPE_WEBHOOK_SECRET || '').trim();
  if (!secret) throw new ApiError('Stripe webhook signing is not configured.', 503);
  const signature = request.headers.get('stripe-signature');
  if (!signature) throw new ApiError('Stripe webhook signature is required.', 400);
  const body = await request.text();
  let event: Stripe.Event;
  try { event = getStripe().webhooks.constructEvent(body, signature, secret); }
  catch { throw new ApiError('Invalid Stripe webhook signature.', 400); }

  if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') return fulfillCoinCheckout(event.data.object as Stripe.Checkout.Session, event);
  if (event.type === 'checkout.session.expired') return expireCoinCheckout(event.data.object as Stripe.Checkout.Session, event);
  return { status: 'ignored', eventType: event.type };
}

