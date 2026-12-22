import Stripe from 'stripe';
import { now, type UserRow } from '@/lib/auth';
import { ApiError } from '@/lib/http';
import { dbGet, dbInsert, dbRun, dbTransaction } from '@/lib/db';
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

function secret() {
  const value = String(process.env.SOCIETY_STRIPE_SECRET_KEY || '').trim();
  if (!/^sk_(test|live)_/.test(value)) throw new ApiError('Sir Society payments are not set up yet.', 503);
  if (value.startsWith('sk_live_') && !liveChargesAllowed()) throw new ApiError('Live Stripe keys only run on the production site. Use an sk_test_ key here.', 503);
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
type PriceTable = { ready: boolean; byRank: Record<number, PriceInfo> };
let priceCache: { at: number; value: PriceTable } | null = null;
const PAID_TIERS = [['socialite', 1], ['premier', 2], ['founder', 3]] as const;

/**
 * What each level costs, read from the Stripe prices the SOCIETY_STRIPE_PRICE_* settings name, so the page shows what
 * Stripe charges. A price counts only if it is active and bills on the right interval. ready means every level has a
 * monthly price (checkout can open). Kept for five minutes; a failed read is retried after thirty seconds.
 */
export async function societyPrices(): Promise<PriceTable> {
  if (priceCache && Date.now() - priceCache.at < (priceCache.value.ready ? 300_000 : 30_000)) return priceCache.value;
  let stripe: Stripe | null = null;
  try { stripe = societyStripe(); } catch { stripe = null; }
  const read = async (tier: string, interval: 'monthly' | 'annual') => {
    const id = String(process.env[PRICE_ENV[`${tier}:${interval}`]] || '').trim();
    if (!stripe || !id.startsWith('price_')) return null;
    try {
      const price = await stripe.prices.retrieve(id);
      const expected = interval === 'monthly' ? 'month' : 'year';
      return price.active && price.unit_amount != null && price.recurring?.interval === expected && price.recurring.interval_count === 1 ? price.unit_amount : null;
    } catch { return null; }
  };
  const entries = await Promise.all(PAID_TIERS.map(async ([tier, rank]) => [rank, { monthly: await read(tier, 'monthly'), annual: await read(tier, 'annual') }] as const));
  const byRank = Object.fromEntries(entries) as Record<number, PriceInfo>;
  const value = { ready: entries.every(([, info]) => info.monthly != null), byRank };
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

async function eventOnce(event: Stripe.Event) {
  const inserted = await dbGet<{ id: string }>('INSERT INTO society_webhook_events(id,type,received) VALUES(?,?,?) ON CONFLICT(id) DO NOTHING RETURNING id', [event.id, event.type, now()]);
  return Boolean(inserted);
}

async function membershipFromSubscription(subscription: Stripe.Subscription) {
  const priceId = subscription.items.data[0]?.price?.id || '';
  // The price decides the level: it follows upgrades and downgrades, while the checkout metadata keeps the first level.
  const tier = tierFromPriceId(priceId) || (String(subscription.metadata?.tier || '') as SocietyTier);
  const interval = intervalFromPriceId(priceId) || String(subscription.metadata?.interval || '') || 'monthly';
  const userId = Number(subscription.metadata?.userId || 0);
  const societyId = Number(subscription.metadata?.societyId || 0);
  if (!userId || !societyId || !tier || !SOCIETY_TIER_RANK[tier]) {
    const existing = await dbGet<{ user_id:number; society_id:number }>('SELECT user_id,society_id FROM society_memberships WHERE stripe_subscription_id=?', [subscription.id]);
    if (!existing) throw new ApiError('Stripe subscription metadata is incomplete.', 409);
    return { userId:Number(existing.user_id), societyId:Number(existing.society_id), tier:tier || tierFromPriceId(priceId) || 'socialite' as SocietyTier, interval };
  }
  return { userId, societyId, tier, interval };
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
  if (!await eventOnce(event)) return { duplicate: true, eventType: event.type };

  if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
    const session = event.data.object as Stripe.Checkout.Session;
    const checkoutId = Number(session.metadata?.societyCheckoutId || 0);
    const checkout = checkoutId ? await dbGet<{ id:number; user_id:number; society_id:number; checkout_type:string; target_key:string; expected_amount_cents:number; currency:string }>('SELECT * FROM society_checkout_sessions WHERE id=?', [checkoutId]) : null;
    if (!checkout) return { status: 'ignored', reason: 'not-a-society-checkout' };
    if (checkout.checkout_type === 'unlock') {
      if (session.payment_status !== 'paid') return { status: 'pending', checkoutId };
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
      const tier = String(session.metadata?.tier || 'socialite') as SocietyTier;
      const interval = String(session.metadata?.interval || 'monthly');
      await grantMembership({ userId:Number(checkout.user_id), societyId:Number(checkout.society_id), tier, status:'active', billingInterval:interval, customerId:typeof session.customer==='string'?session.customer:null, subscriptionId:typeof session.subscription==='string'?session.subscription:null, currentPeriodEnd:null });
      await dbRun('UPDATE society_checkout_sessions SET status=?,updated=? WHERE id=?', ['paid', now(), checkoutId]);
      return { status:'active', checkoutId };
    }
  }

  if (event.type === 'customer.subscription.created' || event.type === 'customer.subscription.updated' || event.type === 'customer.subscription.deleted') {
    const subscription = event.data.object as Stripe.Subscription;
    const ref = await membershipFromSubscription(subscription);
    const existing = await dbGet<DbRow>('SELECT * FROM society_memberships WHERE user_id=?', [ref.userId]);
    // A late event about an earlier subscription must not overwrite the one the member pays for now.
    if (existing?.stripe_subscription_id && String(existing.stripe_subscription_id) !== subscription.id && membershipKind(existing) === 'paid') {
      return { status: 'ignored', reason: 'other-subscription' };
    }
    const deleted = event.type === 'customer.subscription.deleted';
    // As on Patreon, a paid membership that ends (cancelled, or payment retries exhausted) leaves a free member.
    const status = deleted || ['canceled', 'unpaid', 'incomplete_expired'].includes(subscription.status) ? 'free'
      : PAID_STATUSES.includes(subscription.status) ? subscription.status
      : membershipKind(existing) === 'free' ? 'free' : 'inactive';
    const periodStart = periodStartOf(subscription);
    let tier: SocietyTier = ref.tier;
    let scheduledTier: SocietyTier | null = null;
    let scheduledAt: number | null = null;
    const pending = existing?.scheduled_tier ? String(existing.scheduled_tier) as SocietyTier : null;
    const pendingAt = Number(existing?.scheduled_at || 0);
    // A downgrade already set on the subscription keeps the higher level until the period it was set for has ended.
    if (PAID_STATUSES.includes(status) && pending === ref.tier && pendingAt > now() && !(periodStart && periodStart >= pendingAt)) {
      tier = String(existing?.tier) as SocietyTier;
      scheduledTier = pending;
      scheduledAt = pendingAt;
    }
    await grantMembership({
      userId: ref.userId, societyId: ref.societyId, tier, status, billingInterval: ref.interval,
      customerId: typeof subscription.customer === 'string' ? subscription.customer : null, subscriptionId: subscription.id,
      currentPeriodEnd: periodEndOf(subscription), cancelAtPeriodEnd: Boolean(subscription.cancel_at_period_end || subscription.cancel_at),
      scheduledTier, scheduledAt
    });
    return { status, tier };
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

/**
 * A paying member's own changes, following Patreon:
 * - upgrade: the new level starts now and Stripe charges the prorated difference today (monthly to annual counts as
 *   an upgrade and starts a new year, with the unused month credited);
 * - downgrade: the member keeps their level until the next billing date, when the lower level and price start;
 *   annual memberships do not move down mid-year;
 * - cancel: access stays until the end of the period already paid for, then they stay on as a free member;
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
