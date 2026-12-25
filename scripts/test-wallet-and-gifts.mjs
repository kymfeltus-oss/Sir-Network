/* Coin purchases, refunds, chargebacks and gifts, through the site's own webhook and gift routes. Run it with:
   npm run test:wallet
   SIR_TEST_POSTGRES=postgres://… runs it on a throwaway PostgreSQL on this computer. Nothing is sent to Stripe. */
import Stripe from 'stripe';
import { cleanUp, engine, load, request, rows, run, token } from './lib/direct.mjs';

const SECRET = 'whsec_test_only';
Object.assign(process.env, { COINS_ENABLED: 'true', STRIPE_SECRET_KEY: 'sk_test_only', STRIPE_WEBHOOK_SECRET: SECRET, GIFTS_ENABLED: '' });
for (const name of ['VERCEL', 'VERCEL_ENV', 'COINS_ALLOW_LIVE', 'DEV_AUTH_BYPASS', 'SIR_LOCAL_AUTH_BYPASS']) delete process.env[name];
globalThis.fetch = async (url) => { throw new Error(`These tests make no outside requests: ${url}`); };

/* Stripe's answers. A payment is in good order unless a test says otherwise; 'no access' is a key that may not read it. */
const stripe = new Stripe('sk_test_only');
const stamp = Date.now().toString(36);
const payments = new Map();
let sessions = 0;
Object.getPrototypeOf(stripe.checkout.sessions).create = async (input) => ({ id: `cs_test_${stamp}${++sessions}`, url: 'https://checkout.stripe.test/pay', livemode: false, metadata: input.metadata });
let openSession = null;
Object.getPrototypeOf(stripe.checkout.sessions).retrieve = async () => openSession;
Object.getPrototypeOf(stripe.paymentIntents).retrieve = async (id) => {
  if (payments.get(id) === 'no access') throw Object.assign(new Error('No access'), { code: 'test_no_access' });
  return { id, latest_charge: payments.get(id) ?? { amount: 499, amount_refunded: 0, refunded: false, disputed: false } };
};

const { ensureDatabaseSchema } = await load('lib/db.ts');
const { hashSession } = await load('lib/auth.ts').then((auth) => auth.hashSession ? auth : load('lib/session-token.ts'));
const { ensureSocietySchema } = await load('lib/society.ts');
const coins = await load('lib/monetization/coins.ts');
const config = await load('lib/monetization/config.ts');
const webhook = (await load('app/api/coins/webhook/route.ts')).POST;
const gifts = (await load('app/api/live/gifts/route.ts')).POST;
const bundles = (await load('app/api/coins/bundles/route.ts')).GET;
const checkoutStatus = (await load('app/api/coins/checkout/[sessionId]/route.ts')).GET;

let failures = 0;
const check = (name, ok, got = '') => { if (!ok) failures += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${typeof got === 'string' ? got : JSON.stringify(got)}`}`); };
const same = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), { got, want });

await ensureDatabaseSchema();
await ensureSocietySchema();
// A throwaway database that an earlier run left marked.
await run("DELETE FROM network_settings WHERE key='monetization.production_database'");
let made = 0;
async function person(admin = false) {
  const name = `w${stamp}${++made}`, secret = token();
  const [{ id }] = await rows(`INSERT INTO users(email,handle,name,password,created,admin) VALUES(?,?,?,'x',1,${admin ? 'TRUE' : 'FALSE'}) RETURNING id`, `${name}@example.test`, name, name);
  await run('INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)', hashSession(secret), id, 9999999999);
  return { id: Number(id), email: `${name}@example.test`, cookie: `sir_session=${secret}` };
}
const wallet = async (who) => { const [row] = await rows('SELECT balance,frozen FROM coin_wallets WHERE user_id=?', who.id); return { balance: Number(row?.balance || 0), frozen: Boolean(row?.frozen) }; };
const purchaseRow = async (id) => (await rows('SELECT * FROM coin_purchases WHERE id=?', id))[0];
const earned = async (who) => Number((await rows('SELECT earned_coins FROM creator_balances WHERE user_id=?', who.id))[0]?.earned_coins || 0);
const platform = async () => Number((await rows("SELECT earned_coins FROM coin_platform WHERE id='main'"))[0]?.earned_coins || 0);
const ledger = async (account, id) => Number((await rows(`SELECT COALESCE(SUM(delta),0) AS n FROM coin_ledger WHERE account=? AND ${id == null ? 'user_id IS NULL' : 'user_id=?'}`, ...(id == null ? [account] : [account, id])))[0].n);

let events = 0;
async function deliver(type, object, { livemode = false, id = `evt_${stamp}_${++events}`, secret = SECRET } = {}) {
  const body = JSON.stringify({ id, object: 'event', type, livemode, data: { object } });
  const response = await webhook(new Request('http://localhost/api/coins/webhook', { method: 'POST', body, headers: { 'stripe-signature': stripe.webhooks.generateTestHeaderString({ payload: body, secret }) } }));
  return { status: response.status, body: await response.json() };
}
/** A checkout for 550 coins at $4.99, made the way the site makes one. */
async function buy(who) {
  const user = (await rows('SELECT * FROM users WHERE id=?', who.id))[0];
  const { purchaseId, sessionId } = await coins.createCoinCheckout(user, request('/api/coins/checkout'), 'popular');
  const metadata = { purchaseId: String(purchaseId), userId: String(who.id), bundleId: 'popular' };
  const pi = `pi_${stamp}_${purchaseId}`;
  const session = { id: sessionId, livemode: false, status: 'complete', payment_status: 'paid', amount_total: 499, currency: 'usd', payment_intent: pi, metadata };
  return {
    id: purchaseId, pi, session,
    pay: (options) => deliver('checkout.session.completed', session, options),
    refund: (cents = 499, options, over = {}) => deliver('charge.refunded', { id: `ch_${purchaseId}`, amount: 499, currency: 'usd', amount_refunded: cents, refunded: cents === 499, payment_intent: pi, metadata, ...over }, options),
    dispute: (options) => deliver('charge.dispute.created', { id: `dp_${purchaseId}`, payment_intent: pi, status: 'needs_response', metadata: {} }, options),
  };
}
const bought = async (who) => { const purchase = await buy(who); await purchase.pay(); return purchase; };
async function gift(who, body) {
  const response = await gifts(request('/api/live/gifts', { method: 'POST', cookie: who.cookie, body }));
  return { status: response.status, body: await response.json() };
}
const send = (who, giftId, quantity = 1) => gift(who, { giftId, quantity, clientRequestId: crypto.randomUUID() });

async function goLive(host) {
  const id = crypto.randomUUID(), at = Date.now();
  await run("UPDATE live_sessions SET status='ended',ended_at=? WHERE status IN ('starting','live','ending')", at);
  await run("INSERT INTO live_sessions(id,host_user_id,title,status,media_architecture,started_at,revision,created_at,updated_at) VALUES(?,?,'Wallet test','live','direct_p2p',?,0,?,?)", id, host.id, at, at, at);
}

try {
  const host = await person(true);
  await goLive(host);
  await config.setCreatorShareBps(8000);

  // Ordinary purchase.
  let who = await person();
  let purchase = await bought(who);
  same('a paid checkout adds its coins once', await wallet(who), { balance: 550, frozen: false });
  await purchase.pay(); await purchase.pay();
  same('the same payment reported again adds nothing', await wallet(who), { balance: 550, frozen: false });
  check('Stripe\'s test mark is kept on the purchase', [false, 0].includes((await purchaseRow(purchase.id)).livemode), await purchaseRow(purchase.id));
  check('a wrong signature is refused', (await purchase.pay({ secret: 'whsec_other' })).status === 400);

  who = await person(); purchase = await buy(who);
  payments.set(purchase.pi, 'no access');
  await purchase.pay();
  same('a key that may not read payments still adds the coins', (await wallet(who)).balance, 550);

  // 1. The refund or dispute comes before the credit.
  who = await person(); purchase = await buy(who);
  check('1: a refund before the payment is accepted', (await purchase.refund()).status === 200);
  await purchase.pay();
  same('1: refund, then payment: no coins', [(await wallet(who)).balance, (await purchaseRow(purchase.id)).status], [0, 'refunded']);
  who = await person(); purchase = await buy(who);
  await purchase.dispute(); await purchase.pay();
  same('1: dispute, then payment: no coins', [(await wallet(who)).balance, (await purchaseRow(purchase.id)).status], [0, 'disputed']);
  who = await person(); purchase = await buy(who);
  await purchase.refund(100); await purchase.pay();
  same('1: part refund, then payment: no coins, owner reviews', [(await wallet(who)).balance, (await purchaseRow(purchase.id)).status], [0, 'review']);
  await purchase.refund();
  same('1: refunding the rest takes nothing', [(await wallet(who)).balance, (await purchaseRow(purchase.id)).status], [0, 'refunded']);
  who = await person(); purchase = await buy(who);
  payments.set(purchase.pi, { amount: 499, amount_refunded: 499, refunded: true, disputed: false });
  openSession = purchase.session;
  const status = await checkoutStatus(request(`/api/coins/checkout/${purchase.session.id}`, { cookie: who.cookie }), { params: Promise.resolve({ sessionId: purchase.session.id }) });
  same('1: the buyer\'s status page adds no coins once Stripe shows a refund', [status.status, (await wallet(who)).balance, (await purchaseRow(purchase.id)).status], [200, 0, 'refunded']);
  who = await person(); purchase = await buy(who);
  await purchase.refund(499, {}, { payment_intent: 'pi_someone_else', metadata: { purchaseId: String(purchase.id), userId: '1', bundleId: 'popular' } });
  await purchase.pay();
  same('1: another product\'s refund with the same number changes nothing', (await wallet(who)).balance, 550);
  let raced = [];
  for (let i = 0; i < 8; i += 1) {
    who = await person(); purchase = await buy(who);
    await Promise.all(i % 2 ? [purchase.pay(), purchase.dispute()] : [purchase.refund(), purchase.pay()]);
    raced.push((await wallet(who)).balance);
  }
  same('1: payment and refund or dispute at one moment: never any coins left', raced, Array(8).fill(0));

  // 2. Refund events at the same moment. The other 550 coins must survive.
  raced = [];
  for (let i = 0; i < 8; i += 1) {
    who = await person(); await bought(who); purchase = await bought(who);
    const answers = await Promise.all(i % 2 ? [purchase.refund(), purchase.dispute()] : [purchase.refund(250), purchase.refund(), purchase.refund()]);
    raced.push([(await wallet(who)).balance, await ledger('wallet', who.id), answers.every((answer) => answer.status === 200)]);
  }
  same('2: refunds at one moment take the coins once, and the ledger agrees', raced, Array(8).fill([550, 550, true]));
  who = await person(); purchase = await bought(who);
  await Promise.all([1, 2, 3].map(() => purchase.refund(499, { id: `evt_same_${purchase.id}` })));
  same('2: one event delivered three times at once', [(await wallet(who)).balance, await ledger('wallet', who.id)], [0, 0]);

  // 3. Chargebacks and what the host earned.
  who = await person(); purchase = await bought(who);
  let before = [await earned(host), await platform()];
  check('3: gifts are sent', (await send(who, 'mic', 3)).status === 201 && (await send(who, 'mic', 2)).status === 201);
  same('3: the host earned their share', [await earned(host) - before[0], await platform() - before[1]], [400, 100]);
  await purchase.dispute();
  same('3: a chargeback takes back the host\'s and the platform\'s share', [await earned(host) - before[0], await platform() - before[1]], [0, 0]);
  same('3: the buyer keeps nothing and is on hold', await wallet(who), { balance: 0, frozen: true });
  await purchase.dispute(); await purchase.refund();
  same('3: later events take nothing more', [await earned(host) - before[0], await platform() - before[1]], [0, 0]);
  who = await person(); await bought(who); purchase = await bought(who);
  before = [await earned(host), await platform()];
  await send(who, 'crown', 1); await send(who, 'mic', 3); // 800 of 1,100 spent, 300 left: 250 of this purchase are in gifts.
  await purchase.dispute();
  same('3: only the unpaid part of the gifts is reversed', [await earned(host) - before[0], await platform() - before[1], (await wallet(who)).balance], [440, 110, 0]);
  who = await person(); purchase = await bought(who);
  before = await earned(host);
  await send(who, 'mic', 5); await purchase.refund();
  same('3: an ordinary refund leaves the host\'s earnings', await earned(host) - before, 400);
  await purchase.dispute();
  same('3: a chargeback after that refund still reverses them', await earned(host) - before, 0);
  who = await person(); purchase = await bought(who);
  await send(who, 'mic', 5);
  const spent = await earned(host);
  await run('UPDATE creator_balances SET earned_coins=10 WHERE user_id=?', host.id);
  check('3: a host with less left never goes below zero', (await purchase.dispute()).status === 200 && await earned(host) === 0, await earned(host));
  await run('UPDATE creator_balances SET earned_coins=? WHERE user_id=?', spent, host.id);
  check('3: a second dispute on it is still accepted', (await purchase.dispute()).status === 200);

  // 4. One gift, sent again.
  who = await person(); await bought(who);
  const once = { giftId: 'mic', quantity: 1, clientRequestId: crypto.randomUUID() };
  const first = await gift(who, once), again = await gift(who, once);
  same('4: a retry gets the first answer and costs nothing', [first.status, again.status, again.body.duplicate, again.body.event?.id === first.body.event?.id, (await wallet(who)).balance], [201, 201, true, true, 450]);
  const together = { ...once, clientRequestId: crypto.randomUUID() };
  const answers = await Promise.all([1, 2, 3, 4].map(() => gift(who, together)));
  same('4: four copies at one moment cost one gift, and all succeed', [answers.map((answer) => answer.status), (await wallet(who)).balance], [[201, 201, 201, 201], 350]);
  check('4: the id cannot be reused for another gift', (await gift(who, { ...once, giftId: 'rose' })).status === 409);
  for (const [name, clientRequestId] of [['missing', undefined], ['empty', ''], ['too short', 'abc'], ['too long', 'a'.repeat(161)], ['not text', 12345678], ['odd characters', 'abc def;ghi']]) {
    check(`4: a request id that is ${name} is refused`, (await gift(who, { ...once, clientRequestId })).status === 400);
  }
  same('4: refused gifts cost nothing', (await wallet(who)).balance, 350);
  const flood = await Promise.all(Array.from({ length: 6 }, () => send(who, 'mic')));
  same('4: gifts at one moment never overspend', [flood.filter((answer) => answer.status === 201).length, (await wallet(who)).balance], [3, 50]);
  await run("UPDATE live_sessions SET status='ended',ended_at=? WHERE status='live'", Date.now());
  check('4: a retry after the show ended still gets its answer', (await gift(who, once)).body.duplicate === true);
  check('no new gift after the show ended', (await send(who, 'rose')).status === 409);
  await goLive(host);

  // 6. The gift switch.
  who = await person(); await bought(who);
  for (const value of ['false', '0', 'off', 'flase']) {
    process.env.GIFTS_ENABLED = value;
    check(`6: GIFTS_ENABLED=${value} stops gifts`, (await send(who, 'rose')).status === 503);
  }
  same('6: a stopped gift costs nothing', (await wallet(who)).balance, 550);
  for (const value of ['true', '']) {
    process.env.GIFTS_ENABLED = value;
    check(`6: GIFTS_ENABLED=${value || '(empty)'} allows gifts`, (await send(who, 'rose')).status === 201);
  }

  // 5. Test payments and the production database. Last, because the mark stays.
  who = await person(); purchase = await buy(who);
  const offered = async () => (await (await bundles()).json()).purchasesEnabled;
  check('5: test checkout is open on a separate database', await offered());
  check('5: a live event is ignored outside production', (await purchase.pay({ livemode: true })).body.status === 'ignored' && (await wallet(who)).balance === 0);
  Object.assign(process.env, { VERCEL_ENV: 'production', STRIPE_SECRET_KEY: 'sk_live_only' });
  check('5: production ignores a test event', (await purchase.pay()).body.status === 'ignored');
  await bundles();
  same('5: the production site marks its database', (await rows("SELECT value FROM network_settings WHERE key='monetization.production_database'"))[0]?.value, '1');
  Object.assign(process.env, { VERCEL_ENV: 'preview', STRIPE_SECRET_KEY: 'sk_test_only' });
  check('5: a preview on that database refuses a test payment', (await purchase.pay()).status === 403);
  check('5: a preview on that database refuses a test refund', (await purchase.refund()).status === 403);
  check('5: a preview on that database sells nothing', !await offered() && await buy(who).then(() => false, (error) => error.status === 503));
  same('5: no coins came from any of it', (await wallet(who)).balance, 0);

  // Every balance is the sum of its ledger lines (the host's was set by hand above, and put back).
  const wrong = await rows("SELECT w.user_id FROM coin_wallets w WHERE w.balance<>(SELECT COALESCE(SUM(l.delta),0) FROM coin_ledger l WHERE l.user_id=w.user_id AND l.account='wallet')");
  same('every wallet matches its ledger', wrong.length, 0);
  same('the platform balance matches its ledger', await platform(), await ledger('platform', null));
} finally { cleanUp(); }
console.log(failures ? `\n${failures} FAILED on ${engine}` : `\nALL PASS on ${engine}`);
process.exit(failures ? 1 : 0);
