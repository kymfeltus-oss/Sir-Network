import Stripe from 'stripe';
import { now, type UserRow } from '@/lib/auth';
import { ApiError } from '@/lib/http';
import { dbGet, dbInsert, dbRun, dbTransaction } from '@/lib/db';
import {
  defaultSociety,
  ensureSocietySchema,
  grantMembership,
  grantUnlock,
  SOCIETY_TIER_RANK,
  type SocietyTier
} from '@/lib/society';

let client: Stripe | null = null;

function secret() {
  const value = String(process.env.SOCIETY_STRIPE_SECRET_KEY || '').trim();
  if (!/^sk_test_/.test(value) && process.env.SOCIETY_STRIPE_ALLOW_LIVE !== '1') {
    throw new ApiError('Sir Society checkout is configured for Stripe test mode. Set SOCIETY_STRIPE_SECRET_KEY to an sk_test_ key.', 503);
  }
  if (!/^sk_(test|live)_/.test(value)) throw new ApiError('Sir Society Stripe key is not configured.', 503);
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

const MONTHLY_AMOUNT: Record<string, number> = { socialite: 500, premier: 1500, founder: 3000 };

export function priceIdFor(tier: string, interval: string) {
  const key = `${tier}:${interval}`;
  const env = PRICE_ENV[key];
  const value = env ? String(process.env[env] || '').trim() : '';
  if (!value.startsWith('price_')) throw new ApiError(`Stripe price is not configured for ${tier} ${interval}.`, 503);
  return value;
}

export function tierFromPriceId(priceId: string) {
  for (const [key, env] of Object.entries(PRICE_ENV)) if (String(process.env[env] || '').trim() === priceId) return key.split(':')[0] as SocietyTier;
  return null;
}

export function intervalFromPriceId(priceId: string) {
  for (const [key, env] of Object.entries(PRICE_ENV)) if (String(process.env[env] || '').trim() === priceId) return key.split(':')[1] as 'monthly' | 'annual';
  return null;
}

function baseUrl(request: Request) {
  const configured = String(process.env.BASE_PUBLIC_URL || process.env.NEXT_PUBLIC_SITE_URL || '').trim();
  const candidate = configured || new URL(request.url).origin;
  try { return new URL(candidate).origin; } catch { return new URL(request.url).origin; }
}

function annualAmount(tier: string) {
  return Math.round((MONTHLY_AMOUNT[tier] || 0) * 12 * 0.85);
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
    const priceId = priceIdFor(tier, interval);
    const targetKey = `membership:${tier}:${interval}`;
    const checkoutId = await dbInsert('INSERT INTO society_checkout_sessions(user_id,society_id,checkout_type,target_key,expected_amount_cents,currency,status,created,updated) VALUES(?,?,?,?,?,?,?,?,?)', [user.id, society.id, 'subscription', targetKey, interval === 'annual' ? annualAmount(tier) : MONTHLY_AMOUNT[tier], 'usd', 'pending', now(), now()]);
    try {
      const session = await stripe.checkout.sessions.create({
        mode: 'subscription',
        customer_email: user.email,
        line_items: [{ price: priceId, quantity: 1 }],
        success_url: `${origin}/society?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${origin}/society?checkout=cancelled`,
        metadata: { societyCheckoutId: String(checkoutId), userId: String(user.id), societyId: String(society.id), checkoutType: 'subscription', tier, interval },
        subscription_data: {
          metadata: { userId: String(user.id), societyId: String(society.id), tier, interval },
          ...(input.trial === true ? { trial_period_days: 7 } : {})
        }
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

function periodEnd(subscription: Stripe.Subscription) {
  const raw = (subscription as unknown as { current_period_end?: number }).current_period_end;
  return raw ? Number(raw) : null;
}

async function membershipFromSubscription(subscription: Stripe.Subscription) {
  const priceId = subscription.items.data[0]?.price?.id || '';
  const tier = (String(subscription.metadata?.tier || '') as SocietyTier) || tierFromPriceId(priceId);
  const interval = String(subscription.metadata?.interval || '') || intervalFromPriceId(priceId) || 'monthly';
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

  if (event.type === 'customer.subscription.updated' || event.type === 'customer.subscription.deleted') {
    const subscription = event.data.object as Stripe.Subscription;
    const ref = await membershipFromSubscription(subscription);
    const deleted = event.type === 'customer.subscription.deleted';
    const activeStatuses = new Set(['active','trialing']);
    const status = deleted ? 'canceled' : subscription.status;
    const tier = deleted || !activeStatuses.has(status) ? 'visitor' as SocietyTier : ref.tier;
    await grantMembership({ userId:ref.userId, societyId:ref.societyId, tier, status, billingInterval:ref.interval, customerId:typeof subscription.customer==='string'?subscription.customer:null, subscriptionId:subscription.id, currentPeriodEnd:periodEnd(subscription) });
    return { status, tier };
  }

  if (event.type === 'invoice.paid') {
    const invoice = event.data.object as Stripe.Invoice;
    const subscriptionId = typeof (invoice as unknown as { subscription?: string }).subscription === 'string' ? (invoice as unknown as { subscription: string }).subscription : '';
    const membership = subscriptionId ? await dbGet<{ user_id:number }>('SELECT user_id FROM society_memberships WHERE stripe_subscription_id=?', [subscriptionId]) : null;
    if (membership) {
      await dbRun('INSERT INTO society_invoices(id,user_id,amount_paid_cents,currency,description,hosted_invoice_url,created) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING', [invoice.id, membership.user_id, Number(invoice.amount_paid || 0), String(invoice.currency || 'usd'), 'SIR. Society membership', String(invoice.hosted_invoice_url || ''), Number(invoice.created || now())]);
    }
    return { status:'invoice-recorded' };
  }

  return { status: 'ignored', eventType: event.type };
}
