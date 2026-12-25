import Stripe from 'stripe';
import { now, type UserRow } from '@/lib/auth';
import { ApiError } from '@/lib/http';
import { dbAll, dbGet, dbInsert, dbRun, dbTransaction } from '@/lib/db';
import { type DbRow } from '@/lib/db';
import {
  defaultSociety,
  ensureSocietySchema,
  grantMembership,
  grantUnlock,
  membershipFor,
  membershipKind,
  PAID_STATUSES,
  SOCIETY_TIER_RANK,
  type SocietyTier
} from '@/lib/society';

let client: Stripe | null = null;

/**
 * Real charges run on the production deployment only: on Vercel that is the production environment, and a server
 * outside Vercel must opt in with SOCIETY_STRIPE_ALLOW_LIVE=1. Preview and local servers need a test key.
 */
function liveChargesAllowed() {
  if (process.env.VERCEL === '1') return process.env.VERCEL_ENV === 'production';
  return process.env.SOCIETY_STRIPE_ALLOW_LIVE === '1';
}

/** A standard secret key (sk_) or a restricted key (rk_), live or test. Stripe accounts may only issue restricted keys. */
const SERVER_KEY = /^(sk|rk)_(test|live)_/;
const LIVE_KEY = /^(sk|rk)_live_/;

function secret() {
  const value = String(process.env.SOCIETY_STRIPE_SECRET_KEY || '').trim();
  if (!SERVER_KEY.test(value)) throw new ApiError('Sir Society payments are not set up yet.', 503);
  if (LIVE_KEY.test(value) && !liveChargesAllowed()) throw new ApiError('Live Stripe keys only run on the production site. Use a test key (sk_test_ or rk_test_) here.', 503);
  return value;
}

export function societyStripe() {
  client ??= new Stripe(secret());
  return client;
}

const PRICE_ENV: Record<string, string> = {
  'socialite:monthly': 'SOCIETY_STRIPE_PRICE_SOCIALITE_MONTHLY',
  'socialite:annual': 'SOCIETY_STRIPE_PRICE_SOCIALITE_ANNUAL',
  'premier:monthly': 'SOCIETY_STRIPE_PRICE_PREMIER_MONTHLY',
  'premier:annual': 'SOCIETY_STRIPE_PRICE_PREMIER_ANNUAL',
  'founder:monthly': 'SOCIETY_STRIPE_PRICE_FOUNDER_MONTHLY',
  'founder:annual': 'SOCIETY_STRIPE_PRICE_FOUNDER_ANNUAL'
};

export function priceIdFor(tier: string, interval: string) {
  const key = `${tier}:${interval}`;
  const env = PRICE_ENV[key];
  const value = env ? String(process.env[env] || '').trim() : '';
  if (!value.startsWith('price_')) {
    // Annual prices are optional: with none set the Society is monthly-only, so asking for annual is a choice, not a setup fault.
    if (interval === 'annual') throw new ApiError('Annual billing is not offered right now. Choose monthly billing.', 400);
    throw new ApiError(`Stripe price is not configured for ${tier} ${interval}.`, 503);
  }
  return value;
}

/** The setting a Stripe price ID belongs to. A blank ID never matches an unset price setting. */
function priceKey(priceId: string) {
  if (!priceId) return null;
  for (const [key, env] of Object.entries(PRICE_ENV)) if (String(process.env[env] || '').trim() === priceId) return key;
  return null;
}

export function tierFromPriceId(priceId: string) {
  return (priceKey(priceId)?.split(':')[0] as SocietyTier | undefined) ?? null;
}

export function intervalFromPriceId(priceId: string) {
  return (priceKey(priceId)?.split(':')[1] as 'monthly' | 'annual' | undefined) ?? null;
}

function baseUrl(request: Request) {
  const configured = String(process.env.BASE_PUBLIC_URL || process.env.NEXT_PUBLIC_SITE_URL || '').trim();
  const candidate = configured || new URL(request.url).origin;
  try { return new URL(candidate).origin; } catch { return new URL(request.url).origin; }
}

type PriceInfo = { monthly: number | null; annual: number | null };
/**
 * One line of the creator-only payments check: which setting, whether it works, and in plain words why not and how to
 * fix it. It never carries a setting's value, only its name and what its shape or Stripe's answer says about it.
 */
export type PaymentsCheck = {
  kind: 'key' | 'webhook' | 'price';
  setting: string;
  rank?: number;
  interval?: 'monthly' | 'annual';
  state: 'ok' | 'problem' | 'optional';
  message: string;
};
type PriceTable = { ready: boolean; byRank: Record<number, PriceInfo>; setup: PaymentsCheck[] };
let priceCache: { at: number; value: PriceTable } | null = null;
const PAID_TIERS = [['socialite', 1], ['premier', 2], ['founder', 3]] as const;
const KEY_SETTING = 'SOCIETY_STRIPE_SECRET_KEY';
const WEBHOOK_SETTING = 'SOCIETY_STRIPE_WEBHOOK_SECRET';

/** Why the secret key cannot be used, judged from its prefix alone, or null when it can. secret() enforces the same rules. */
function secretKeyProblem(value: string) {
  if (!value) return 'Not set. Add a secret key from Stripe → Developers → API keys. It starts with sk_live_ or rk_live_ (sk_test_ or rk_test_ in test mode).';
  if (/^["'`]/.test(value)) return 'The value starts with a quote mark. Paste the key without quotes.';
  if (/^pk_/.test(value)) return 'This is a publishable key (pk_…). Use a secret key, which starts with sk_live_ or rk_live_ (sk_test_ or rk_test_ in test mode).';
  if (/^whsec_/.test(value)) return `This is a webhook signing secret (whsec_…). It belongs in ${WEBHOOK_SETTING}; this setting needs a secret key (sk_ or rk_).`;
  if (!SERVER_KEY.test(value)) return 'This is not a Stripe secret key. It must start with sk_live_, rk_live_, sk_test_ or rk_test_.';
  if (LIVE_KEY.test(value) && !liveChargesAllowed()) return 'This is a live key, and live keys only run on the production site. This server needs a test key (sk_test_ or rk_test_).';
  return null;
}

/** Why a price setting cannot be a Stripe price ID, judged from its shape, or null when it can. */
function priceIdProblem(value: string) {
  if (/^["'`]/.test(value)) return 'The value starts with a quote mark. Paste the price ID without quotes.';
  if (/^prod_/.test(value)) return 'This is a product ID (prod_…). Open the product in Stripe and copy the ID of its price, which starts with price_.';
  if (!value.startsWith('price_')) return 'This is not a Stripe price ID. It must start with price_.';
  return null;
}

/** Stripe's answer to a price lookup, in plain words. Built from the error's type and code only: its own text can quote IDs. */
function priceLookupProblem(error: unknown, mode: 'live' | 'test') {
  const e = (error ?? {}) as { type?: string; statusCode?: number; code?: string };
  if (e.type === 'StripeAuthenticationError' || e.statusCode === 401) return { keyRejected: true, message: 'Not checked: Stripe did not accept the secret key.' };
  if (e.type === 'StripePermissionError' || e.statusCode === 403) return { keyRejected: false, message: 'The secret key is not allowed to read prices. In Stripe → Developers → API keys, edit this restricted key and set Prices to Read.' };
  if (e.code === 'resource_missing' || e.statusCode === 404) {
    const other = mode === 'live' ? 'test' : 'live';
    return { keyRejected: false, message: `Stripe has no price with this ID for the ${mode}-mode key. It is most likely a ${other}-mode price (check the Test mode switch in Stripe when you copy it), or it belongs to another Stripe account.` };
  }
  if (e.type === 'StripeConnectionError') return { keyRejected: false, message: 'Stripe could not be reached just now. This is checked again within 30 seconds.' };
  return { keyRejected: false, message: `Stripe returned an error (${e.code || e.type || 'unknown'}).` };
}

function amountText(cents: number, currency: string) {
  const amount = (cents / 100).toFixed(2);
  return currency === 'usd' ? `$${amount}` : `${amount} ${currency.toUpperCase()}`;
}

/**
 * What each level costs, read from the Stripe prices the SOCIETY_STRIPE_PRICE_* settings name, so the page shows what
 * Stripe charges. A price counts only if it is active and bills on the right interval. ready means every level has a
 * monthly price (checkout can open). setup says, for the creator, why each setting works or not. Kept for five minutes;
 * a failed read is retried after thirty seconds.
 */
export async function societyPrices(): Promise<PriceTable> {
  if (priceCache && Date.now() - priceCache.at < (priceCache.value.ready ? 300_000 : 30_000)) return priceCache.value;
  const key = String(process.env[KEY_SETTING] || '').trim();
  const keyProblem = secretKeyProblem(key);
  const mode = LIVE_KEY.test(key) ? 'live' : 'test';
  const restricted = key.startsWith('rk_');
  let stripe: Stripe | null = null;
  if (!keyProblem) { try { stripe = societyStripe(); } catch { stripe = null; } }
  let keyRejected = false;

  const read = async (tier: string, rank: number, interval: 'monthly' | 'annual'): Promise<{ amount: number | null; check: PaymentsCheck }> => {
    const setting = PRICE_ENV[`${tier}:${interval}`];
    const result = (state: PaymentsCheck['state'], message: string, amount: number | null = null) => ({ amount, check: { kind: 'price' as const, setting, rank, interval, state, message } });
    const id = String(process.env[setting] || '').trim();
    if (!id) return interval === 'annual'
      ? result('optional', 'Not set, so this level is monthly only.')
      : result('problem', 'Not set. Checkout opens once all three monthly prices are set.');
    const shape = priceIdProblem(id);
    if (shape) return result('problem', shape);
    if (!stripe) return result('problem', 'Not checked: fix the Stripe secret key first.');
    try {
      const price = await stripe.prices.retrieve(id);
      const expected = interval === 'monthly' ? 'month' : 'year';
      const count = price.recurring?.interval_count ?? 1;
      if (!price.active) return result('problem', 'This price is archived in Stripe. Use an active price.');
      if (!price.recurring) return result('problem', 'This is a one-time price. Memberships need a recurring price.');
      if (price.recurring.interval !== expected || count !== 1) return result('problem', `This price bills every ${count === 1 ? '' : `${count} `}${price.recurring.interval}${count === 1 ? '' : 's'}. It must bill every ${expected}.`);
      if (price.unit_amount == null) return result('problem', 'This price has no fixed amount (tiered, usage-based or customer-chosen). Use a fixed price.');
      const currency = String(price.currency || '').toLowerCase();
      // Checkout records memberships in US dollars, and the webhook only activates a payment in the recorded currency.
      if (currency !== 'usd') return result('problem', `This price is in ${currency.toUpperCase()}. Society checkout records payments in US dollars, so members paying this price would be charged without their membership switching on. Use a USD price.`, price.unit_amount);
      return result('ok', `Works: ${amountText(price.unit_amount, currency)} a ${expected}.`, price.unit_amount);
    } catch (error) {
      const problem = priceLookupProblem(error, mode);
      if (problem.keyRejected) keyRejected = true;
      return result('problem', problem.message);
    }
  };

  const reads = await Promise.all(PAID_TIERS.map(async ([tier, rank]) => ({ rank, monthly: await read(tier, rank, 'monthly'), annual: await read(tier, rank, 'annual') })));
  const byRank = Object.fromEntries(reads.map(r => [r.rank, { monthly: r.monthly.amount, annual: r.annual.amount }])) as Record<number, PriceInfo>;

  const webhook = String(process.env[WEBHOOK_SETTING] || '').trim();
  const annual = reads.map(r => r.annual.check);
  const setup: PaymentsCheck[] = [
    {
      kind: 'key', setting: KEY_SETTING,
      state: keyProblem || keyRejected ? 'problem' : 'ok',
      message: keyProblem || (keyRejected
        ? 'Stripe did not accept this key. It may be mistyped, rolled or revoked: copy it again from Stripe → Developers → API keys.'
        : restricted
          ? `Set (${mode} mode, restricted key). Besides Prices: Read, it needs write access to Checkout Sessions, Customers, Subscriptions and Customer portal.`
          : `Set (${mode} mode).`)
    },
    {
      kind: 'webhook', setting: WEBHOOK_SETTING,
      state: webhook && !/^["'`]/.test(webhook) && webhook.startsWith('whsec_') ? 'ok' : 'problem',
      message: !webhook
        ? 'Not set. Checkout could still charge members, but their memberships would not switch on. Add the signing secret of your /api/society/webhook endpoint in Stripe (it starts with whsec_).'
        : /^["'`]/.test(webhook) ? 'The value starts with a quote mark. Paste the signing secret without quotes.'
        : !webhook.startsWith('whsec_') ? 'This is not a webhook signing secret. It must start with whsec_ (Stripe → Developers → Webhooks → your endpoint → Signing secret).'
        : 'Set. This page cannot test it against your Stripe endpoint; Stripe’s webhook page shows any failed deliveries.'
    },
    ...reads.map(r => r.monthly.check),
    // With no annual price at all, one line says the Society is monthly-only instead of three identical ones.
    ...(annual.every(c => c.state === 'optional')
      ? [{ kind: 'price' as const, setting: 'SOCIETY_STRIPE_PRICE_*_ANNUAL', interval: 'annual' as const, state: 'optional' as const, message: 'Not set, so memberships are monthly only.' }]
      : annual)
  ];
  const value = { ready: reads.every(r => r.monthly.amount != null), byRank, setup };
  priceCache = { at: Date.now(), value };
  return value;
}

function periodEndOf(subscription: Stripe.Subscription) {
  const item = subscription.items?.data?.[0] as (Stripe.SubscriptionItem & { current_period_end?: number }) | undefined;
  const raw = item?.current_period_end ?? (subscription as unknown as { current_period_end?: number }).current_period_end;
  return raw ? Number(raw) : null;
}

function periodStartOf(subscription: Stripe.Subscription) {
  const item = subscription.items?.data?.[0] as (Stripe.SubscriptionItem & { current_period_start?: number }) | undefined;
  const raw = item?.current_period_start ?? (subscription as unknown as { current_period_start?: number }).current_period_start;
  return raw ? Number(raw) : null;
}

export async function createSocietyCheckout(user: UserRow, request: Request, input: Record<string, unknown>) {
  await ensureSocietySchema();
  const society = await defaultSociety();
  const mode = String(input.mode || 'subscription');
  const stripe = societyStripe();
  const origin = baseUrl(request);

  if (mode === 'portal') {
    const membership = await dbGet<{ stripe_customer_id: string }>('SELECT stripe_customer_id FROM society_memberships WHERE user_id=? AND society_id=?', [user.id, society.id]);
    if (!membership?.stripe_customer_id) throw new ApiError('No Stripe customer is connected to this membership yet.', 409);
    const portal = await stripe.billingPortal.sessions.create({ customer: membership.stripe_customer_id, return_url: `${origin}/society?billing=return` });
    return { url: portal.url, mode: 'portal' };
  }

  if (mode === 'subscription') {
    const tier = String(input.tier || '') as SocietyTier;
    const interval = String(input.interval || 'monthly');
    if (!['socialite','premier','founder'].includes(tier) || !['monthly','annual'].includes(interval)) throw new ApiError('Invalid Society tier or billing interval.', 400);
    const membership = await membershipFor(user.id, society.id);
    // A paying member changes level on their membership (prorated, as on Patreon); a second subscription would bill twice.
    if (membershipKind(membership) === 'paid') throw new ApiError('You already have a paid membership. Change your level from the Membership tab instead.', 409);
    const priceId = priceIdFor(tier, interval);
    const amount = (await societyPrices()).byRank[SOCIETY_TIER_RANK[tier]]?.[interval === 'annual' ? 'annual' : 'monthly'];
    if (amount == null) throw new ApiError(`The ${tier} ${interval} price is not available in Stripe yet.`, 503);
    await closeOtherSubscriptionCheckouts(user.id, society.id);
    const targetKey = `membership:${tier}:${interval}`;
    const checkoutId = await dbInsert('INSERT INTO society_checkout_sessions(user_id,society_id,checkout_type,target_key,expected_amount_cents,currency,status,created,updated) VALUES(?,?,?,?,?,?,?,?,?)', [user.id, society.id, 'subscription', targetKey, amount, 'usd', 'pending', now(), now()]);
    const customerId = String(membership?.stripe_customer_id || '');
    try {
      const session = await stripe.checkout.sessions.create({
        mode: 'subscription',
        ...(customerId ? { customer: customerId } : { customer_email: user.email }),
        line_items: [{ price: priceId, quantity: 1 }],
        success_url: `${origin}/society?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${origin}/society?checkout=cancelled`,
        metadata: { societyCheckoutId: String(checkoutId), userId: String(user.id), societyId: String(society.id), checkoutType: 'subscription', tier, interval },
        // No trial: the browser cannot ask for free days; a creator-run promotion would be set up in Stripe.
        subscription_data: { metadata: { userId: String(user.id), societyId: String(society.id), tier, interval } }
      }, { idempotencyKey: `society-sub:${checkoutId}` });
      if (!session.url) throw new Error('Stripe did not return a checkout URL.');
      await dbRun('UPDATE society_checkout_sessions SET stripe_session_id=?,updated=? WHERE id=?', [session.id, now(), checkoutId]);
      return { url: session.url, sessionId: session.id, mode, tier, interval };
    } catch {
      await dbRun('UPDATE society_checkout_sessions SET status=?,updated=? WHERE id=?', ['review', now(), checkoutId]).catch(() => undefined);
      throw new ApiError('Society checkout could not be started. No charge was made.', 502);
    }
  }

  if (mode === 'unlock') {
    const unlockType = String(input.unlockType || '');
    const targetId = Number(input.targetId || 0);
    if (!['post','collection'].includes(unlockType) || !Number.isSafeInteger(targetId) || targetId < 1) throw new ApiError('Invalid unlock target.', 400);
    const target = unlockType === 'post'
      ? await dbGet<{ title:string; one_time_price_cents:number }>('SELECT title,one_time_price_cents FROM society_posts WHERE id=? AND society_id=?', [targetId, society.id])
      : await dbGet<{ title:string; one_time_price_cents:number }>('SELECT title,one_time_price_cents FROM society_collections WHERE id=? AND society_id=?', [targetId, society.id]);
    const priceCents = Number(target?.one_time_price_cents || 0);
    if (!target || priceCents < 100) throw new ApiError('This item is not available for one-time purchase.', 409);
    const targetKey = `${unlockType}:${targetId}`;
    const existing = await dbGet('SELECT 1 AS ok FROM society_unlocks WHERE user_id=? AND society_id=? AND target_key=?', [user.id, society.id, targetKey]);
    if (existing) throw new ApiError('You already own this item.', 409);
    const checkoutId = await dbInsert('INSERT INTO society_checkout_sessions(user_id,society_id,checkout_type,target_key,expected_amount_cents,currency,status,created,updated) VALUES(?,?,?,?,?,?,?,?,?)', [user.id, society.id, 'unlock', targetKey, priceCents, 'usd', 'pending', now(), now()]);
    try {
      const session = await stripe.checkout.sessions.create({
        mode: 'payment', customer_email: user.email,
        line_items: [{ price_data: { currency: 'usd', product_data: { name: `SIR. Society Unlock: ${target.title}` }, unit_amount: priceCents }, quantity: 1 }],
        success_url: `${origin}/society?unlock=success&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${origin}/society?unlock=cancelled`,
        metadata: { societyCheckoutId: String(checkoutId), userId: String(user.id), societyId: String(society.id), checkoutType: 'unlock', targetKey }
      }, { idempotencyKey: `society-unlock:${checkoutId}` });
      if (!session.url) throw new Error('Stripe did not return a checkout URL.');
      await dbRun('UPDATE society_checkout_sessions SET stripe_session_id=?,updated=? WHERE id=?', [session.id, now(), checkoutId]);
      return { url: session.url, sessionId: session.id, mode, targetKey };
    } catch {
      await dbRun('UPDATE society_checkout_sessions SET status=?,updated=? WHERE id=?', ['review', now(), checkoutId]).catch(() => undefined);
      throw new ApiError('Society unlock checkout could not be started. No charge was made.', 502);
    }
  }

  throw new ApiError('Invalid checkout mode.', 400);
}

/**
 * One membership checkout at a time: a page left open in another tab is closed, so it cannot be paid as well. One that
 * was paid a moment ago, before Stripe's notice reached us, stops a second purchase.
 */
async function closeOtherSubscriptionCheckouts(userId: number, societyId: number) {
  const open = await dbAll<{ id: number; stripe_session_id: string }>("SELECT id,stripe_session_id FROM society_checkout_sessions WHERE user_id=? AND society_id=? AND checkout_type='subscription' AND status='pending' AND stripe_session_id IS NOT NULL AND created>?", [userId, societyId, now() - 2 * 86400]);
  for (const row of open) {
    let paid = false;
    try {
      const session = await societyStripe().checkout.sessions.retrieve(row.stripe_session_id).catch(error => { if (missingInStripe(error)) return null; throw error; });
      if (session?.status === 'open') await societyStripe().checkout.sessions.expire(session.id);
      const subscriptionId = session?.status === 'complete' ? stripeId(session.subscription) : null;
      paid = Boolean(subscriptionId && PAID_STATUSES.includes((await currentSubscription(subscriptionId))?.status || ''));
    } catch { throw new ApiError('Your earlier checkout could not be closed just now. No charge was made. Try again in a moment.', 502); }
    if (paid) throw new ApiError('Your payment is being confirmed. Refresh the page in a moment.', 409);
    await dbRun("UPDATE society_checkout_sessions SET status='expired',updated=? WHERE id=? AND status='pending'", [now(), row.id]);
  }
}

/** Records an event id inside the current transaction; false when it was already handled (a repeat delivery). */
async function eventOnce(event: Stripe.Event) {
  const inserted = await dbGet<{ id: string }>('INSERT INTO society_webhook_events(id,type,received) VALUES(?,?,?) ON CONFLICT(id) DO NOTHING RETURNING id', [event.id, event.type, now()]);
  return Boolean(inserted);
}

/** Whose membership a subscription is, or null when it belongs to another product on the same Stripe account. */
async function membershipFromSubscription(subscription: Stripe.Subscription) {
  const userId = Number(subscription.metadata?.userId || 0);
  const societyId = Number(subscription.metadata?.societyId || 0);
  if (userId && societyId) return { userId, societyId };
  const existing = await dbGet<{ user_id:number; society_id:number }>('SELECT user_id,society_id FROM society_memberships WHERE stripe_subscription_id=?', [subscription.id]);
  if (existing) return { userId:Number(existing.user_id), societyId:Number(existing.society_id) };
  if (!subscription.metadata?.userId && !subscription.metadata?.societyId) return null;
  throw new ApiError('Stripe subscription metadata is incomplete.', 409);
}

const stripeId = (value: string | { id: string } | null | undefined) => typeof value === 'string' ? value : value?.id || null;

/** The subscription as Stripe has it now, or null when Stripe no longer knows it. */
async function currentSubscription(id: string) {
  return societyStripe().subscriptions.retrieve(id).catch(error => { if (missingInStripe(error)) return null; throw error; });
}

/**
 * Brings a membership in line with its subscription. Stripe may deliver events late or out of order, so an event only
 * says which subscription to look at: what counts is its state in Stripe now, read while this member's row is locked.
 * A member has one subscription. If two were paid for (two tabs), the newer one stays and the other is cancelled.
 */
async function syncSubscription(subscriptionId: string, ref: { userId: number; societyId: number }, checkoutPaid = false) {
  await dbRun('UPDATE society_memberships SET updated=updated WHERE user_id=?', [ref.userId]);
  const subscription = await currentSubscription(subscriptionId);
  const existing = await dbGet<DbRow>('SELECT * FROM society_memberships WHERE user_id=?', [ref.userId]);
  const held = String(existing?.stripe_subscription_id || '');
  const other = Boolean(held && held !== subscriptionId);
  const paying = Boolean(subscription && PAID_STATUSES.includes(subscription.status));
  // A late event about an earlier subscription must not touch the membership that replaced it.
  if (other && !paying) return { status: 'ignored', reason: 'other-subscription' };
  if (!subscription || !paying) {
    // A paid membership that ends (cancelled, or payment retries exhausted) ends: there is no free membership.
    if (existing) await grantMembership({ ...ref, tier: 'visitor', status: 'inactive', subscriptionId, customerId: stripeId(subscription?.customer), currentPeriodEnd: subscription ? periodEndOf(subscription) : null });
    return { status: 'inactive' };
  }

  const alreadyPaid = !other && membershipKind(existing) === 'paid';
  if (!alreadyPaid && !checkoutPaid) {
    // Bank payments take days: Stripe can call the subscription active before its first payment has cleared.
    const [checkout] = (await societyStripe().checkout.sessions.list({ subscription: subscriptionId, limit: 1 })).data;
    if (checkout?.payment_status === 'unpaid') return { status: 'pending', reason: 'payment-not-cleared' };
  }

  const rival = other && membershipKind(existing) === 'paid' ? await currentSubscription(held) : null;
  if (rival && PAID_STATUSES.includes(rival.status) && rival.created > subscription.created) {
    await cancelDuplicate(subscriptionId, held);
    return { status: 'superseded' };
  }

  const priceId = subscription.items.data[0]?.price?.id || '';
  // The price decides the level: it follows upgrades and downgrades, while the checkout metadata keeps the first level.
  const priced = tierFromPriceId(priceId) || String(subscription.metadata?.tier || '') as SocietyTier;
  if (!SOCIETY_TIER_RANK[priced] && held !== subscriptionId) throw new ApiError('Stripe subscription metadata is incomplete.', 409);
  const paidTier: SocietyTier = SOCIETY_TIER_RANK[priced] ? priced : 'socialite';
  let tier = paidTier;
  let scheduledTier: SocietyTier | null = null;
  let scheduledAt: number | null = null;
  const pending = !other && existing?.scheduled_tier ? String(existing.scheduled_tier) as SocietyTier : null;
  const pendingAt = Number(existing?.scheduled_at || 0);
  const periodStart = periodStartOf(subscription);
  // A downgrade already set on the subscription keeps the higher level until the period it was set for has ended.
  if (pending === paidTier && pendingAt > now() && !(periodStart && periodStart >= pendingAt)) {
    tier = String(existing?.tier) as SocietyTier;
    scheduledTier = pending;
    scheduledAt = pendingAt;
  }
  await grantMembership({
    ...ref, tier, status: subscription.status, billingInterval: intervalFromPriceId(priceId) || String(subscription.metadata?.interval || '') || 'monthly',
    customerId: stripeId(subscription.customer), subscriptionId, currentPeriodEnd: periodEndOf(subscription),
    cancelAtPeriodEnd: Boolean(subscription.cancel_at_period_end || subscription.cancel_at), scheduledTier, scheduledAt
  });
  // Last, so a failure undoes the rest and Stripe's retry does it all again.
  if (rival) await cancelDuplicate(held, subscriptionId);
  return { status: subscription.status, tier };
}

/** Ends the extra subscription of a member who paid twice. Its payment is not refunded here: the owner does that in Stripe. */
async function cancelDuplicate(subscriptionId: string, keptId: string) {
  await cancelNow(subscriptionId, `Duplicate SIR. Society membership, replaced by ${keptId}. Its payment may need a refund.`);
  console.warn('[society] a duplicate subscription was cancelled; its payment may need a refund in Stripe:', subscriptionId);
}

/** The one-time purchase a refunded or disputed payment was for, or null when it was for something else. */
async function unlockCheckoutFor(event: Stripe.Event) {
  if (event.type !== 'charge.refunded' && event.type !== 'charge.dispute.created') return null;
  // A partial refund leaves the purchase in place.
  if (event.type === 'charge.refunded' && !(event.data.object as Stripe.Charge).refunded) return null;
  const payment = stripeId((event.data.object as Stripe.Charge | Stripe.Dispute).payment_intent);
  if (!payment) return null;
  const [session] = (await societyStripe().checkout.sessions.list({ payment_intent: payment, limit: 1 })).data;
  return session?.metadata?.checkoutType === 'unlock' ? Number(session.metadata.societyCheckoutId || 0) || null : null;
}

/** Takes back a refunded or disputed purchase, unless the member also paid for the same item another time. */
async function revokeUnlock(checkoutId: number, status: 'refunded' | 'disputed') {
  const checkout = await dbGet<{ user_id: number; society_id: number; target_key: string }>("SELECT user_id,society_id,target_key FROM society_checkout_sessions WHERE id=? AND checkout_type='unlock'", [checkoutId]);
  if (!checkout) return { status: 'ignored', reason: 'not-a-society-checkout' };
  // Kept on the checkout, so a late notice that it was paid does not open the item again.
  await dbRun('UPDATE society_checkout_sessions SET status=?,updated=? WHERE id=?', [status, now(), checkoutId]);
  if (!await dbGet("SELECT 1 AS ok FROM society_checkout_sessions WHERE user_id=? AND society_id=? AND target_key=? AND checkout_type='unlock' AND status='paid' LIMIT 1", [checkout.user_id, checkout.society_id, checkout.target_key])) {
    await dbRun('DELETE FROM society_unlocks WHERE user_id=? AND society_id=? AND target_key=?', [checkout.user_id, checkout.society_id, checkout.target_key]);
  }
  return { status, checkoutId };
}

export async function handleSocietyStripeWebhook(request: Request) {
  await ensureSocietySchema();
  const webhookSecret = String(process.env.SOCIETY_STRIPE_WEBHOOK_SECRET || '').trim();
  if (!webhookSecret) throw new ApiError('Sir Society Stripe webhook secret is not configured.', 503);
  const signature = request.headers.get('stripe-signature');
  if (!signature) throw new ApiError('Stripe webhook signature is required.', 400);
  const raw = await request.text();
  let event: Stripe.Event;
  try { event = societyStripe().webhooks.constructEvent(raw, signature, webhookSecret); }
  catch { throw new ApiError('Invalid Stripe webhook signature.', 400); }
  const reversedCheckoutId = await unlockCheckoutFor(event);
  // Together or not at all: if the work fails, the event is not marked as handled, so Stripe's retry does it again.
  return dbTransaction(async () => {
    if (!await eventOnce(event)) return { duplicate: true, eventType: event.type };
    if (reversedCheckoutId) return revokeUnlock(reversedCheckoutId, event.type === 'charge.refunded' ? 'refunded' : 'disputed');
    return applySocietyEvent(event);
  });
}

async function applySocietyEvent(event: Stripe.Event) {
  if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
    const session = event.data.object as Stripe.Checkout.Session;
    const checkoutId = Number(session.metadata?.societyCheckoutId || 0);
    // Locked first, so a refund of the same purchase arriving at this moment is seen or waits.
    if (checkoutId) await dbRun('UPDATE society_checkout_sessions SET updated=updated WHERE id=?', [checkoutId]);
    const checkout = checkoutId ? await dbGet<{ id:number; user_id:number; society_id:number; checkout_type:string; target_key:string; expected_amount_cents:number; currency:string; status:string }>('SELECT * FROM society_checkout_sessions WHERE id=?', [checkoutId]) : null;
    if (!checkout) return { status: 'ignored', reason: 'not-a-society-checkout' };
    if (checkout.checkout_type === 'unlock') {
      if (session.payment_status !== 'paid') return { status: 'pending', checkoutId };
      if (['refunded', 'disputed'].includes(String(checkout.status))) return { status: String(checkout.status), checkoutId };
      if (Number(session.amount_total || 0) !== Number(checkout.expected_amount_cents) || String(session.currency || '').toLowerCase() !== String(checkout.currency).toLowerCase()) {
        await dbRun('UPDATE society_checkout_sessions SET status=?,updated=? WHERE id=?', ['review', now(), checkoutId]);
        return { status: 'review', checkoutId };
      }
      await grantUnlock({ userId:Number(checkout.user_id), societyId:Number(checkout.society_id), targetKey:String(checkout.target_key), paymentIntentId:typeof session.payment_intent === 'string' ? session.payment_intent : null });
      await dbRun('INSERT INTO society_invoices(id,user_id,amount_paid_cents,currency,description,hosted_invoice_url,created) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING', [`checkout:${session.id}`, checkout.user_id, Number(session.amount_total || checkout.expected_amount_cents), String(session.currency || checkout.currency), `SIR. Society ${checkout.target_key} purchase`, '', now()]);
      await dbRun('UPDATE society_checkout_sessions SET status=?,updated=? WHERE id=?', ['paid', now(), checkoutId]);
      return { status: 'paid', checkoutId };
    }
    if (checkout.checkout_type === 'subscription') {
      const subscriptionId = stripeId(session.subscription);
      // checkout.session.async_payment_succeeded follows once a delayed payment clears.
      if (!subscriptionId || session.payment_status === 'unpaid') return { status: 'pending', checkoutId };
      const result = await syncSubscription(subscriptionId, { userId: Number(checkout.user_id), societyId: Number(checkout.society_id) }, true);
      await dbRun('UPDATE society_checkout_sessions SET status=?,updated=? WHERE id=?', [result.status === 'superseded' ? 'superseded' : 'paid', now(), checkoutId]);
      return { ...result, checkoutId };
    }
  }

  if (event.type === 'customer.subscription.created' || event.type === 'customer.subscription.updated' || event.type === 'customer.subscription.deleted') {
    const subscription = event.data.object as Stripe.Subscription;
    const ref = await membershipFromSubscription(subscription);
    if (!ref) return { status: 'ignored', reason: 'not-a-society-subscription' };
    return syncSubscription(subscription.id, ref);
  }

  if (event.type === 'invoice.paid') {
    const invoice = event.data.object as Stripe.Invoice;
    // Newer Stripe API versions name the subscription under parent.subscription_details; older ones on the invoice.
    const details = (invoice as unknown as { parent?: { subscription_details?: { subscription?: string | { id: string } } | null } | null }).parent?.subscription_details;
    const fromParent = typeof details?.subscription === 'string' ? details.subscription : details?.subscription?.id;
    const legacy = (invoice as unknown as { subscription?: string | { id: string } | null }).subscription;
    const subscriptionId = fromParent || (typeof legacy === 'string' ? legacy : legacy?.id) || '';
    const membership = subscriptionId ? await dbGet<{ user_id:number }>('SELECT user_id FROM society_memberships WHERE stripe_subscription_id=?', [subscriptionId]) : null;
    if (membership && Number(invoice.amount_paid || 0) > 0) {
      const reason = String(invoice.billing_reason || '');
      const description = reason === 'subscription_create' ? 'SIR. Society membership' : reason === 'subscription_update' ? 'SIR. Society level change (prorated)' : 'SIR. Society membership renewal';
      await dbRun('INSERT INTO society_invoices(id,user_id,amount_paid_cents,currency,description,hosted_invoice_url,created) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING', [invoice.id, membership.user_id, Number(invoice.amount_paid || 0), String(invoice.currency || 'usd'), description, String(invoice.hosted_invoice_url || ''), Number(invoice.created || now())]);
    }
    return { status: membership ? 'invoice-recorded' : 'ignored' };
  }

  return { status: 'ignored', eventType: event.type };
}

const missingInStripe = (error: unknown) => (error as { code?: string })?.code === 'resource_missing';

async function cancelNow(subscriptionId: string, comment?: string) {
  const stripe = societyStripe();
  try {
    if ((await stripe.subscriptions.retrieve(subscriptionId)).status !== 'canceled') await stripe.subscriptions.cancel(subscriptionId, comment ? { cancellation_details: { comment } } : {});
  } catch (error) { if (!missingInStripe(error)) throw error; }
}

/**
 * Stops all Society billing for an account that is being deleted: its subscription ends now, and a checkout that is
 * still open is closed. Throws when Stripe cannot confirm it, so the account is kept rather than billed unseen.
 */
export async function endSocietyBilling(userId: number) {
  const membership = await dbGet<{ stripe_subscription_id: string | null; status: string }>('SELECT stripe_subscription_id,status FROM society_memberships WHERE user_id=?', [userId]);
  const checkouts = await dbAll<{ stripe_session_id: string }>("SELECT stripe_session_id FROM society_checkout_sessions WHERE user_id=? AND status='pending' AND stripe_session_id IS NOT NULL AND created>?", [userId, now() - 2 * 86400]);
  try {
    if (membership?.stripe_subscription_id && !['inactive', 'canceled'].includes(String(membership.status))) await cancelNow(String(membership.stripe_subscription_id));
    for (const { stripe_session_id: id } of checkouts) {
      const session = await societyStripe().checkout.sessions.retrieve(id).catch(error => { if (missingInStripe(error)) return null; throw error; });
      if (session?.status === 'open') await societyStripe().checkout.sessions.expire(id);
      // Paid a moment ago, before Stripe's notice reached us.
      if (session?.status === 'complete' && session.subscription) await cancelNow(typeof session.subscription === 'string' ? session.subscription : session.subscription.id);
    }
  } catch (error) {
    console.error('[account-deletion] Society billing could not be ended:', (error as { type?: string; code?: string }).code || (error as { type?: string }).type || 'unknown');
    throw new ApiError('Your Society membership could not be cancelled just now, so nothing was deleted. Try again in a few minutes.', 503);
  }
}

/**
 * A paying member's own changes, following Patreon:
 * - upgrade: the new level starts now and Stripe charges the prorated difference today (monthly to annual counts as
 *   an upgrade and starts a new year, with the unused month credited);
 * - downgrade: the member keeps their level until the next billing date, when the lower level and price start;
 *   annual memberships do not move down mid-year;
 * - cancel: access stays until the end of the period already paid for, then the membership ends;
 * - resume: undoes a cancellation before it takes effect.
 */
export async function manageSocietyMembership(user: UserRow, input: Record<string, unknown>) {
  await ensureSocietySchema();
  const society = await defaultSociety();
  const action = String(input.action || '');
  if (!['change', 'cancel', 'resume'].includes(action)) throw new ApiError('Choose a membership change.', 400);
  const membership = await membershipFor(user.id, society.id);
  if (membershipKind(membership) !== 'paid' || !membership?.stripe_subscription_id) throw new ApiError('There is no paid membership to change.', 409);
  const stripe = societyStripe();
  const subscription = await stripe.subscriptions.retrieve(String(membership.stripe_subscription_id));
  const item = subscription.items.data[0];
  if (!item || subscription.status === 'canceled') throw new ApiError('This membership has ended in Stripe. Refresh the page.', 409);
  const accessTier = String(membership.tier) as SocietyTier;
  const accessRank = SOCIETY_TIER_RANK[accessTier] || 0;
  const interval = String(membership.billing_interval || intervalFromPriceId(item.price.id) || 'monthly');
  const status = String(membership.status);
  const base = { userId: user.id, societyId: society.id, status, subscriptionId: subscription.id, customerId: typeof subscription.customer === 'string' ? subscription.customer : null };

  if (action === 'cancel') {
    if (Number(membership.cancel_at_period_end || 0)) return { status: 'cancelling', until: Number(membership.current_period_end || 0) || null };
    const updated = await stripe.subscriptions.update(subscription.id, { cancel_at_period_end: true });
    await grantMembership({ ...base, tier: accessTier, cancelAtPeriodEnd: true, currentPeriodEnd: periodEndOf(updated) });
    return { status: 'cancelling', until: periodEndOf(updated) };
  }
  if (action === 'resume') {
    if (!Number(membership.cancel_at_period_end || 0)) return { status: 'active' };
    const updated = await stripe.subscriptions.update(subscription.id, { cancel_at_period_end: false });
    await grantMembership({ ...base, tier: accessTier, cancelAtPeriodEnd: false, currentPeriodEnd: periodEndOf(updated) });
    return { status: 'active' };
  }

  const target = String(input.tier || '') as SocietyTier;
  const targetInterval = String(input.interval || interval);
  if (!['socialite', 'premier', 'founder'].includes(target) || !['monthly', 'annual'].includes(targetInterval)) throw new ApiError('Invalid Society level or billing interval.', 400);
  if (Number(membership.cancel_at_period_end || 0)) throw new ApiError('Your membership is set to end. Keep it first, then change your level.', 409);
  if (status === 'past_due') throw new ApiError('Your last payment was declined. Update your payment method before changing your level.', 409);
  const targetRank = SOCIETY_TIER_RANK[target];
  const targetPrice = priceIdFor(target, targetInterval);
  const accessPrice = priceIdFor(accessTier, interval);
  const pending = membership.scheduled_tier ? String(membership.scheduled_tier) as SocietyTier : null;

  if (targetRank === accessRank && targetInterval === interval) {
    if (!pending) throw new ApiError('That is already your level.', 409);
    // Staying put after asking to downgrade: back to the current price, nothing charged.
    await stripe.subscriptions.update(subscription.id, { items: [{ id: item.id, price: accessPrice }], proration_behavior: 'none' });
    await grantMembership({ ...base, tier: accessTier, scheduledTier: null, scheduledAt: null });
    return { status: 'kept', tier: accessTier };
  }

  const upgrade = targetRank > accessRank || (targetRank === accessRank && interval === 'monthly' && targetInterval === 'annual');
  if (upgrade) {
    if (interval === 'annual' && targetInterval === 'monthly') throw new ApiError('Annual memberships stay annual until they renew. Choose the annual price for the new level.', 409);
    // A pending downgrade already moved the price down; restore it so the proration starts from what was paid.
    if (pending && item.price.id !== accessPrice) await stripe.subscriptions.update(subscription.id, { items: [{ id: item.id, price: accessPrice }], proration_behavior: 'none' });
    const updated = await stripe.subscriptions.update(subscription.id, {
      items: [{ id: item.id, price: targetPrice }],
      proration_behavior: 'always_invoice',
      payment_behavior: 'pending_if_incomplete'
    });
    if (updated.pending_update) throw new ApiError('The payment for the upgrade did not go through, so your level has not changed. Update your payment method and try again.', 402);
    await grantMembership({ ...base, status: updated.status, tier: target, billingInterval: targetInterval, currentPeriodEnd: periodEndOf(updated), scheduledTier: null, scheduledAt: null });
    return { status: 'upgraded', tier: target, interval: targetInterval };
  }

  if (interval === 'annual') throw new ApiError('Annual memberships cannot move to a lower level mid-year. Cancel renewal, then join the level you want when your year ends.', 409);
  if (targetInterval !== interval) throw new ApiError('Choose the lower level on monthly billing. You can switch to annual once it starts.', 409);
  const at = periodEndOf(subscription) ?? (Number(membership.current_period_end || 0) || null);
  if (!at) throw new ApiError('Your billing date is not known yet. Try again in a minute.', 409);
  // Recorded before Stripe is told, so the webhook that follows keeps the current level until that date.
  await grantMembership({ ...base, tier: accessTier, scheduledTier: target, scheduledAt: at });
  try {
    await stripe.subscriptions.update(subscription.id, { items: [{ id: item.id, price: targetPrice }], proration_behavior: 'none' });
  } catch (error) {
    await grantMembership({ ...base, tier: accessTier, scheduledTier: pending, scheduledAt: pending ? Number(membership.scheduled_at || 0) || null : null });
    throw error;
  }
  return { status: 'downgrading', tier: target, from: accessTier, at };
}
