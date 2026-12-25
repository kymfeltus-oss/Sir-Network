/* SIR. Society access and billing: scheduled media, the private audio feed, Stripe's notices and producers who host.
   Stripe itself is replaced by the small stand-in below; nothing leaves this computer. Run it with `npm run test:society`.
   SIR_TEST_POSTGRES=postgres://… runs it on a throwaway PostgreSQL that has the site's schema. */
import { cleanUp, engine, load, request, rows, run, token } from './lib/direct.mjs';

process.env.SOCIETY_STRIPE_SECRET_KEY = 'sk_test_stand_in';
process.env.SOCIETY_STRIPE_WEBHOOK_SECRET = 'whsec_stand_in';
for (const name of ['SOCIALITE', 'PREMIER', 'FOUNDER']) process.env[`SOCIETY_STRIPE_PRICE_${name}_MONTHLY`] = `price_${name.toLowerCase()}`;
delete process.env.SOCIETY_OWNER_HANDLE; delete process.env.SOCIETY_OWNER_EMAIL; delete process.env.ADMIN_EMAILS;
globalThis.fetch = async (url) => { throw new Error(`These tests make no outside requests: ${url}`); };

const { ensureDatabaseSchema } = await load('lib/db.ts');
const { hashSession } = await load('lib/auth.ts').then((auth) => auth.hashSession ? auth : load('lib/session-token.ts'));
const society = await load('lib/society.ts');
const billing = await load('lib/society-stripe.ts');
const { setSuspended } = await load('lib/moderation.ts');
const { createPublisherSession, clearPublisherSession } = await load('lib/live/broadcast.ts');
const media = (await load('app/api/society/media/[postId]/route.ts')).GET;
const feed = (await load('app/api/society/rss/[token]/route.ts')).GET;
const feedMedia = (await load('app/api/society/rss/[token]/media/[postId]/route.ts')).GET;
const webhook = (await load('app/api/society/webhook/route.ts')).POST;
const signaling = await load('app/api/live/signaling/route.ts');

let failures = 0;
const check = (name, ok, got = '') => { if (!ok) failures += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${JSON.stringify(got)}`}`); };
const now = Math.floor(Date.now() / 1000);

/* The stand-in for Stripe: what it holds now, whatever order its notices arrive in. */
const subs = new Map(); const sessions = new Map(); let expired = []; let failCancel = false;
const missing = () => Object.assign(new Error('missing'), { code: 'resource_missing' });
const stripe = billing.societyStripe();
stripe.subscriptions.retrieve = async (id) => { if (!subs.has(id)) throw missing(); return structuredClone(subs.get(id)); };
stripe.subscriptions.cancel = async (id) => { if (failCancel) throw new Error('Stripe is down'); subs.get(id).status = 'canceled'; return subs.get(id); };
stripe.checkout.sessions.retrieve = async (id) => { if (!sessions.has(id)) throw missing(); return structuredClone(sessions.get(id)); };
stripe.checkout.sessions.expire = async (id) => { expired.push(id); sessions.get(id).status = 'expired'; return sessions.get(id); };
stripe.checkout.sessions.list = async (by) => ({ data: [...sessions.values()].filter((s) => by.subscription ? s.subscription === by.subscription : s.payment_intent === by.payment_intent) });
stripe.checkout.sessions.create = async (input) => { const s = { id: `cs_${sessions.size + 1}`, url: 'https://stripe.test/pay', status: 'open', payment_status: 'unpaid', subscription: null, payment_intent: null, metadata: input.metadata, currency: 'usd', amount_total: input.line_items[0].price_data?.unit_amount ?? 500 }; sessions.set(s.id, s); return s; };
stripe.prices.retrieve = async () => ({ active: true, unit_amount: 500, currency: 'usd', recurring: { interval: 'month', interval_count: 1 } });

let eventCount = 0;
const event = (type, object) => ({ id: `evt_${++eventCount}`, object: 'event', type, data: { object: structuredClone(object) } });
const deliver = async (what) => {
  const body = JSON.stringify(what);
  const response = await webhook(new Request('http://localhost/api/society/webhook', { method: 'POST', body, headers: { 'stripe-signature': stripe.webhooks.generateTestHeaderString({ payload: body, secret: process.env.SOCIETY_STRIPE_WEBHOOK_SECRET }) } }));
  return { http: response.status, ...await response.json() };
};

await ensureDatabaseSchema();
await society.ensureSocietySchema();
const people = {};
const names = ['owner', 'visitor', 'member', 'suspended', 'cancelled', 'late', 'delayed', 'twotabs', 'olderlast', 'retry', 'buyer', 'rebuyer', 'early', 'disputer', 'producer', 'idleproducer', 'formerproducer'];
for (const name of names) {
  const secret = token();
  const role = name === 'owner' ? 'owner' : name.includes('producer') ? 'producer' : 'member';
  const [{ id }] = await rows(`INSERT INTO users(email,handle,name,password,created,admin,role) VALUES(?,?,?,'x',1,${name === 'owner' ? 'TRUE' : 'FALSE'},?) RETURNING id`, `${name}@society.test`, `soc_${name}`, name, role);
  await run('INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)', hashSession(secret), id, 9999999999);
  people[name] = { id: Number(id), email: `${name}@society.test`, admin: name === 'owner', role, cookie: `sir_session=${secret}` };
}
const { owner, visitor, member } = people;
const home = await society.defaultSociety();
const societyId = Number(home.id);
const grant = (who, extra = {}) => society.grantMembership({ userId: who.id, societyId, tier: 'premier', status: 'active', ...extra });
const membership = async (who) => (await rows('SELECT * FROM society_memberships WHERE user_id=?', who.id))[0];
const paid = async (who) => society.membershipKind(await membership(who)) === 'paid';
const post = async (rank, at) => {
  const file = await society.createSocietyMedia(owner, new File(['sound'], 'a.mp3', { type: 'audio/mpeg' }));
  return Number((await society.createSocietyPost(owner, societyId, { type: 'audio', title: 'Drop', body: 'x', minTierRank: rank, scheduledFor: at, mediaId: file.id })).id);
};
const openMedia = async (id, who, headers) => (await media(request(`/api/society/media/${id}`, { cookie: who?.cookie, headers }), { params: Promise.resolve({ postId: String(id) }) })).status;
const checkout = async (who, input) => {
  const made = await billing.createSocietyCheckout(who, request('/api/society/checkout'), input);
  return sessions.get(made.sessionId);
};
let clock = now;
/** The member pays on Stripe's page. */
const pay = (session, who, { cleared = true } = {}) => {
  Object.assign(session, { status: 'complete', payment_status: cleared ? 'paid' : 'unpaid' });
  if (session.metadata.checkoutType === 'unlock') { session.payment_intent = `pi_${session.id}`; return session; }
  const sub = { id: `sub_${session.id}`, status: 'active', created: ++clock, customer: `cus_${session.id}`, cancel_at_period_end: false, metadata: { userId: String(who.id), societyId: String(societyId), tier: session.metadata.tier, interval: 'monthly' },
    items: { data: [{ id: 'si', price: { id: `price_${session.metadata.tier}` }, current_period_start: now, current_period_end: now + 30 * 86400 }] } };
  subs.set(sub.id, sub); session.subscription = sub.id;
  return sub;
};
const subscribe = (who, tier = 'premier') => checkout(who, { mode: 'subscription', tier, interval: 'monthly' });
/** Two pages that were both opened before either was paid: the backstop for when the first could not be closed. */
const openTwo = async (who, first = 'socialite', second = 'premier') => {
  const a = await subscribe(who, first); const b = await subscribe(who, second);
  a.status = 'open'; await run("UPDATE society_checkout_sessions SET status='pending' WHERE stripe_session_id=?", a.id);
  return [a, b];
};

try {
  // M3: media on a scheduled post.
  await grant(member);
  for (const [label, rank] of [['public', 0], ['Premier', 2]]) {
    const later = await post(rank, now + 3600);
    check(`scheduled ${label} post: closed to a signed-out visitor`, await openMedia(later) === 404);
    check(`scheduled ${label} post: closed to a member at that level`, await openMedia(later, member) === 404);
    check(`scheduled ${label} post: "view as" does not open it`, await openMedia(later, member, { 'x-society-view-as': 'admin' }) === 404);
    check(`scheduled ${label} post: open to the creator`, await openMedia(later, owner) === 200);
    await run('UPDATE society_posts SET scheduled_for=? WHERE id=?', now - 1, later);
    check(`released ${label} post: open to a member`, await openMedia(later, member) === 200);
    check(`released ${label} post: signed-out visitor follows the level`, await openMedia(later) === (rank ? 403 : 200));
  }

  // M4: the private audio feed.
  const sound = await post(2, now - 1);
  const listen = async (who) => {
    const { rss_token: key } = await membership(who);
    return [(await feed(request('/x'), { params: Promise.resolve({ token: key }) })).status, (await feedMedia(request('/x'), { params: Promise.resolve({ token: key, postId: String(sound) }) })).status].join();
  };
  await grant(people.suspended); await grant(people.cancelled);
  check('feed: an active member can listen', await listen(member) === '200,200');
  await setSuspended(owner, people.suspended.id, true);
  check('feed: closed while the account is suspended', await listen(people.suspended) === '404,404');
  await setSuspended(owner, people.suspended.id, false);
  check('feed: open again once the suspension is lifted', await listen(people.suspended) === '200,200');
  await run('UPDATE society_memberships SET cancel_at_period_end=1,current_period_end=? WHERE user_id=?', now + 3600, people.cancelled.id);
  check('feed: a cancelled member keeps the period they paid for', await listen(people.cancelled) === '200,200');
  await run('UPDATE society_memberships SET current_period_end=? WHERE user_id=?', now - 1, people.cancelled.id);
  check('feed: closed the moment that period ends', await listen(people.cancelled) === '404,404');
  check('feed: refused by its own check, not the once-a-minute update', (await membership(people.cancelled)).status === 'active');

  // M6: late and out-of-order notices.
  const late = people.late;
  const first = await subscribe(late); const lateSub = pay(first, late);
  const heldCompleted = event('checkout.session.completed', first); const heldActive = event('customer.subscription.updated', lateSub);
  await deliver(event('customer.subscription.created', lateSub));
  check('a paid subscription opens the membership', await paid(late) && (await membership(late)).tier === 'premier');
  lateSub.status = 'canceled';
  await deliver(event('customer.subscription.deleted', lateSub));
  check('a cancellation ends it', !await paid(late));
  await deliver(heldActive);
  check('a late "active" notice does not bring it back', !await paid(late));
  await deliver(heldCompleted);
  check('a late "checkout completed" notice does not bring it back', !await paid(late));
  const again = await subscribe(late); const againSub = pay(again, late);
  await deliver(event('checkout.session.completed', again));
  check('joining again after a cancellation works', await paid(late) && (await membership(late)).stripe_subscription_id === againSub.id);
  await deliver(event('customer.subscription.deleted', lateSub));
  check('a repeat notice about the old subscription changes nothing', await paid(late));

  const slow = await subscribe(people.delayed); const slowSub = pay(slow, people.delayed, { cleared: false });
  await deliver(event('checkout.session.completed', slow));
  await deliver(event('customer.subscription.created', slowSub));
  check('no membership before the payment clears', !await paid(people.delayed));
  slow.payment_status = 'paid';
  await deliver(event('checkout.session.async_payment_succeeded', slow));
  check('the membership opens once it clears', await paid(people.delayed));

  // M6: two tabs.
  const tabs = people.twotabs;
  const tabA = await subscribe(tabs, 'socialite'); const tabB = await subscribe(tabs);
  check('a second checkout closes the first one', expired.includes(tabA.id) && tabA.status === 'expired' && tabB.status === 'open');
  const tabSub = pay(tabB, tabs);
  const refused = await subscribe(tabs).catch((error) => error);
  check('no new checkout while a payment is being confirmed', refused.status === 409, refused.message);
  await deliver(event('checkout.session.completed', tabB));
  check('the paid checkout opens the membership', (await membership(tabs)).stripe_subscription_id === tabSub.id);
  for (const [label, who, order] of [['newer notice last', people.retry, [0, 1]], ['older notice last', people.olderlast, [1, 0]]]) {
    const pair = await openTwo(who); const both = pair.map((one) => pay(one, who));
    await deliver(event('checkout.session.completed', pair[order[0]]));
    if (who === people.retry) {
      failCancel = true;
      const failed = await deliver(event('checkout.session.completed', pair[1]));
      check('both paid: if the extra one cannot be cancelled, nothing is half done', failed.http >= 400 && (await membership(who)).stripe_subscription_id === both[0].id, failed);
      failCancel = false;
    }
    await deliver(event('checkout.session.completed', pair[order[1]]));
    check(`both paid, ${label}: only the newer subscription is left`, both[0].status === 'canceled' && both[1].status === 'active', both.map((s) => s.status));
    check(`both paid, ${label}: the membership follows it`, (await membership(who)).stripe_subscription_id === both[1].id && (await membership(who)).tier === 'premier' && await paid(who));
    await deliver(event('customer.subscription.deleted', both[0]));
    check(`both paid, ${label}: ending the extra one keeps the membership`, await paid(who));
  }

  // M5: refunds and disputes of one-time purchases.
  const item = await post(3, now - 1);
  await run('UPDATE society_posts SET one_time_price_cents=500 WHERE id=?', item);
  const buy = async (who) => pay(await checkout(who, { mode: 'unlock', unlockType: 'post', targetId: item }), who);
  const refund = (bought, full = true) => event('charge.refunded', { id: 'ch', payment_intent: bought.payment_intent, refunded: full });
  const bought = await buy(people.buyer);
  await deliver(event('checkout.session.completed', bought));
  check('a purchase opens the post', await openMedia(item, people.buyer) === 200);
  await deliver(refund(bought, false));
  check('a partial refund keeps it open', await openMedia(item, people.buyer) === 200);
  await deliver(event('charge.refunded', { id: 'ch', payment_intent: 'pi_coins', refunded: true }));
  check('a refund of something else changes nothing', await openMedia(item, people.buyer) === 200);
  await deliver(refund(bought));
  check('a full refund closes it', await openMedia(item, people.buyer) === 403);
  await deliver(event('checkout.session.completed', bought));
  check('a repeat "paid" notice does not reopen it', await openMedia(item, people.buyer) === 403);
  await deliver(event('checkout.session.completed', await buy(people.buyer)));
  check('it can be bought again', await openMedia(item, people.buyer) === 200);
  const early = await buy(people.early);
  await deliver(refund(early)); await deliver(event('checkout.session.completed', early));
  check('a refund that arrives before the purchase still wins', await openMedia(item, people.early) === 403);
  const twice = [await buy(people.rebuyer), await buy(people.rebuyer)];
  for (const one of twice) await deliver(event('checkout.session.completed', one));
  await deliver(refund(twice[0]));
  check('refunding one of two payments keeps it open', await openMedia(item, people.rebuyer) === 200);
  await deliver(refund(twice[1]));
  check('refunding both closes it', await openMedia(item, people.rebuyer) === 403);
  const contested = await buy(people.disputer);
  await deliver(event('checkout.session.completed', contested));
  await deliver(event('charge.dispute.created', { id: 'dp', payment_intent: contested.payment_intent, status: 'needs_response' }));
  check('a dispute closes it', await openMedia(item, people.disputer) === 403);

  // M7: a producer hosting a members-only show.
  const { producer, idleproducer, formerproducer } = people;
  await society.setSocietyLiveGate(owner, 3);
  const camera = async (who, session) => {
    const read = await signaling.GET(request(`/api/live/signaling?channel=${session.channel}&targetId=publisher&sessionId=${session.sessionId}&after=0`, { cookie: who.cookie }));
    const send = await signaling.POST(request('/api/live/signaling', { method: 'POST', cookie: who.cookie, body: { channel: session.channel, sessionId: session.sessionId, senderId: 'publisher', targetId: 'viewer', payload: { type: 'offer', sdp: {} } } }));
    return `${read.status},${send.status}`;
  };
  const { session } = await createPublisherSession(producer.email, producer.id);
  check('the producer hosting can use their camera channel', await camera(producer, session) === '200,200', await camera(producer, session));
  check('another producer cannot', await camera(idleproducer, session) === '403,403');
  check('a member below the level cannot', await camera(visitor, session) === '403,403');
  await run("UPDATE users SET role='member' WHERE id=?", producer.id);
  check('the host cannot once they stop being a producer', await camera(producer, session) === '403,403');
  await run("UPDATE users SET role='producer' WHERE id=?", producer.id);
  await clearPublisherSession(session.sessionId, producer.email);
  check('nor once their camera session is over', await camera(producer, session) === '403,403');
  const { session: next } = await createPublisherSession(formerproducer.email, formerproducer.id);
  await run('UPDATE live_stream_state SET publisher_session_expires_at=1');
  check('nor once it has lapsed', await camera(formerproducer, next) === '403,403');
} finally { cleanUp(); }
console.log(failures ? `${failures} FAILED (${engine})` : `ALL PASSED (${engine})`);
process.exit(failures ? 1 : 0);
