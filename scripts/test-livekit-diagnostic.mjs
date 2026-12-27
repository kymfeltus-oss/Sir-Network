/* The LiveKit check in the Stream destinations panel, against a stand-in LiveKit on this computer. Nothing leaves it.
   Run: npm run test:livekit */
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import http from 'node:http';
import { cleanUp, engine, load, request, rows, run, token } from './lib/direct.mjs';

const KEY = 'APItestkey000001';
const SECRET = 'stand-in-secret-that-must-never-appear';
const ROOM = 'private-room-name';
const STREAM_KEY = 'saved-stream-key-that-must-never-appear-9876';
const RTMP = 'rtmp://a.example.com/live/stream-key-that-must-never-appear';
let failed = 0;
const check = async (name, work) => { try { await work(); console.log(`PASS ${name}`); } catch (error) { failed += 1; console.log(`FAIL ${name}: ${error.message}`); } };

/* Answers as LiveKit Cloud does: plain text for a wrong key or secret, a code for a missing permission. */
let mode = 'normal';
const calls = [];
const standIn = http.createServer((req, res) => {
  let body = '';
  req.on('data', (part) => { body += part; });
  req.on('end', () => {
    calls.push({ path: req.url, body });
    const text = (status, words) => { res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' }); res.end(words); };
    const json = (status, value) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
    if (mode === 'silent') return;
    if (mode === 'down') { json(503, { code: 'unavailable', msg: `down ${SECRET}` }); return; }
    if (mode === 'busy') { json(429, { code: 'resource_exhausted', msg: 'too many' }); return; }
    if (mode === 'website') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<html>'); return; }
    if (mode === 'missing') { text(404, 'not found'); return; }
    const [head, claims, signature] = String(req.headers.authorization || '').replace('Bearer ', '').split('.');
    const { iss, video } = JSON.parse(Buffer.from(claims, 'base64url'));
    if (iss !== KEY) { text(401, 'invalid API key'); return; }
    if (createHmac('sha256', SECRET).update(`${head}.${claims}`).digest('base64url') !== signature) { text(401, `invalid token ${head}`); return; }
    if (mode === 'forbidden' || !video?.roomRecord) { json(401, { code: 'unauthenticated', msg: 'permissions denied' }); return; }
    json(200, { items: mode === 'streaming' ? [1, 2].map((n) => ({ egress_id: `EG_${n}`, room_name: ROOM, status: 'EGRESS_ACTIVE', stream_results: [{ url: RTMP }] })) : [] });
  });
});
await new Promise((done) => { standIn.listen(0, '127.0.0.1', done); });
const good = () => Object.assign(process.env, { LIVEKIT_URL: `ws://127.0.0.1:${standIn.address().port}`, LIVEKIT_API_KEY: KEY, LIVEKIT_API_SECRET: SECRET, STREAM_KEY_ENCRYPTION_KEY: randomBytes(32).toString('base64') });
good();

const logged = [];
for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
  const write = console[level].bind(console);
  console[level] = (...args) => { if (!/^(PASS|FAIL|ALL|\d+ FAILED)/.test(String(args[0]))) logged.push(args.map(String).join(' ')); write(...args); };
}

const { currentUser, hashSession } = await load('lib/auth.ts');
const route = await load('app/api/owner/relay/diagnostic/route.ts');
await currentUser(request('/', { cookie: 'sir_session=none' }));
const destinations = await load('app/api/owner/destinations/route.ts');
const signIn = async (name, role, admin) => {
  const secret = token();
  const [{ id }] = await rows(`INSERT INTO users(email,handle,name,password,created,role,admin) VALUES(?,?,?,'x',1,?,${admin ? 'TRUE' : 'FALSE'}) RETURNING id`, `${name}@example.test`, name, name, role);
  await run('INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)', hashSession(secret), id, 9999999999);
  return `sir_session=${secret}`;
};
const owner = await signIn('diag_owner', 'owner', true);
const member = await signIn('diag_member', 'member', false);
const staff = { administrator: await signIn('diag_admin', 'admin', true), 'admin flag only': await signIn('diag_flag', 'member', true), producer: await signIn('diag_producer', 'producer', false) };
const answers = [];
const ask = async (method, cookie = owner) => {
  const response = await route[method](request('/api/owner/relay/diagnostic', { method, cookie }));
  const text = await response.text();
  answers.push(text);
  return { status: response.status, cache: response.headers.get('cache-control'), ...JSON.parse(text) };
};
const statuses = (answer) => Object.fromEntries(answer.checks.map(({ id, status }) => [id, status]));
const expectTest = async (server, auth, egress, encryption = 'connected') => {
  const before = calls.length;
  const answer = await ask('POST');
  assert.equal(answer.status, 200);
  assert.deepEqual(statuses(answer), { server, auth, egress, encryption });
  return { ...answer, sent: calls.length - before };
};
const passes = async () => (await rows("SELECT id FROM audit WHERE action='stream_destination.livekit_verified'")).length;

await check('signed-out visitors and members are refused, and LiveKit is not asked', async () => {
  for (const method of ['GET', 'POST']) { assert.equal((await ask(method, '')).status, 401); assert.equal((await ask(method, member)).status, 403); }
  assert.equal(calls.length, 0);
});
for (const [who, cookie] of Object.entries(staff)) await check(`${who}: refused the LiveKit check, keeps the rest of the panel`, async () => {
  for (const method of ['GET', 'POST']) {
    const answer = await ask(method, cookie);
    assert.equal(answer.status, 403); assert.deepEqual(Object.keys(answer).sort(), ['cache', 'error', 'status']);
  }
  assert.equal(calls.length, 0);
  const use = async (method, body) => { const response = await destinations[method](request('/api/owner/destinations', { method, cookie, body })); const text = await response.text(); answers.push(text); assert.equal(response.status, 200, text); return JSON.parse(text); };
  const { destinations: [saved], canTestLiveKit } = await use('POST', { platform: 'youtube', serverUrl: 'rtmps://a.rtmps.youtube.com/live2', streamKey: STREAM_KEY, title: 'T' });
  assert.equal(canTestLiveKit, false); assert.equal(saved.keyEnding, STREAM_KEY.slice(-4));
  const [stored] = await rows('SELECT key_sealed FROM stream_destinations'); assert.match(stored.key_sealed, /^v1\./); assert.ok(!stored.key_sealed.includes(STREAM_KEY));
  assert.equal((await use('PATCH', { id: saved.id, title: 'New' })).destinations[0].title, 'New');
  assert.equal((await use('GET')).canTestLiveKit, false);
  assert.deepEqual((await use('DELETE', { id: saved.id })).destinations, []);
});
await check('the owner is offered the check', async () => {
  const response = await destinations.GET(request('/api/owner/destinations', { cookie: owner }));
  assert.equal((await response.json()).canTestLiveKit, true);
});
await check('opening the panel does not contact LiveKit', async () => {
  const answer = await ask('GET');
  assert.deepEqual(statuses(answer), { server: 'unverified', auth: 'unverified', egress: 'unverified', encryption: 'connected' });
  assert.equal(answer.lastVerifiedAt, null); assert.equal(answer.activeEgress, null); assert.equal(answer.cache, 'no-store'); assert.equal(calls.length, 0);
});
await check('a full pass sends one ListEgress request and keeps the time', async () => {
  const answer = await expectTest('connected', 'connected', 'connected');
  assert.equal(answer.sent, 1); assert.equal(answer.activeEgress, 0);
  assert.ok(Math.abs(Date.now() - answer.lastVerifiedAt) < 10_000);
  assert.equal((await ask('GET')).lastVerifiedAt, answer.lastVerifiedAt); assert.equal(await passes(), 1);
});
await check('active streams are counted and nothing else about them is returned', async () => {
  mode = 'streaming';
  assert.equal((await expectTest('connected', 'connected', 'connected')).activeEgress, 2);
});
await check('during a live, a pass and a failure change nothing but the audit log', async () => {
  await run("INSERT INTO live_relays(session_id,room,egress_id,status,targets,created,updated) VALUES('on-air','sir-live-on-air','EG_1','running','[]',1,1)");
  const names = engine === 'sqlite' ? await rows("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'") : await rows("SELECT tablename AS name FROM pg_tables WHERE schemaname='public'");
  const everything = async () => { const all = {}; for (const { name } of names) if (name !== 'audit') all[name] = JSON.stringify(await rows(`SELECT * FROM "${name}"`), (_, value) => typeof value === 'bigint' ? String(value) : value); return all; };
  const before = await everything();
  assert.ok(names.length > 20 && before.live_relays.includes('on-air'));
  await expectTest('connected', 'connected', 'connected');
  mode = 'down'; await expectTest('failed', 'unverified', 'unverified');
  assert.deepEqual(await everything(), before);
  await run("DELETE FROM live_relays WHERE session_id='on-air'");
});
const kept = await passes();
const failure = async (name, setUp, expected) => check(name, async () => {
  good(); mode = 'normal'; setUp();
  const answer = await expectTest(...expected);
  assert.ok(answer.sent <= 1, `${answer.sent} requests`); assert.equal(answer.activeEgress, expected[2] === 'connected' ? 0 : null);
  assert.equal(await passes(), kept, 'a failed test was kept as a pass'); assert.ok(answer.lastVerifiedAt, 'the last pass was lost');
});
await failure('wrong key', () => { process.env.LIVEKIT_API_KEY = 'APIwrong'; }, ['connected', 'failed', 'unverified']);
await failure('wrong secret', () => { process.env.LIVEKIT_API_SECRET = 'wrong'; }, ['connected', 'failed', 'unverified']);
await failure('missing permission', () => { mode = 'forbidden'; }, ['connected', 'connected', 'failed']);
await failure('server error', () => { mode = 'down'; }, ['failed', 'unverified', 'unverified']);
await failure('request limit', () => { mode = 'busy'; }, ['connected', 'unverified', 'unverified']);
await failure('an ordinary website', () => { mode = 'website'; }, ['failed', 'unverified', 'unverified']);
await failure('an address without LiveKit', () => { mode = 'missing'; }, ['failed', 'unverified', 'unverified']);
await failure('nothing at the address', () => { process.env.LIVEKIT_URL = 'ws://127.0.0.1:1'; }, ['failed', 'unverified', 'unverified']);
await failure('no answer in time', () => { mode = 'silent'; }, ['failed', 'unverified', 'unverified']);
await failure('LiveKit settings missing', () => { delete process.env.LIVEKIT_API_SECRET; }, ['failed', 'unverified', 'unverified']);
await failure('encryption key missing', () => { delete process.env.STREAM_KEY_ENCRYPTION_KEY; }, ['connected', 'connected', 'connected', 'failed']);
await failure('encryption key too short', () => { process.env.STREAM_KEY_ENCRYPTION_KEY = randomBytes(16).toString('base64'); }, ['connected', 'connected', 'connected', 'failed']);

await check('a failed request to LiveKit Cloud is not sent again', async () => {
  good(); process.env.LIVEKIT_URL = 'wss://stand-in.livekit.cloud';
  const real = globalThis.fetch;
  let sent = 0;
  // The SDK only tries other regions for LiveKit Cloud addresses, so those are answered here and never leave this computer.
  globalThis.fetch = async (url) => {
    sent += 1;
    return String(url).includes('/settings/regions') ? Response.json({ regions: [{ region: 'b', url: 'https://b.livekit.cloud', distance: '1' }] }) : new Response('{"code":"unavailable","msg":"x"}', { status: 503, headers: { 'content-type': 'application/json' } });
  };
  try {
    const { EgressClient } = await import('livekit-server-sdk');
    await new EgressClient('https://stand-in.livekit.cloud', KEY, SECRET).listEgress({ active: true }).catch(() => undefined);
    assert.ok(sent > 1, 'the SDK no longer retries by itself, so this test proves nothing');
    sent = 0;
    await expectTest('failed', 'unverified', 'unverified');
    assert.equal(sent, 1);
  } finally { globalThis.fetch = real; }
});
await check('only the list of active streams was ever asked for', async () => {
  assert.ok(calls.length > 0);
  for (const { path, body } of calls) { assert.equal(path, '/twirp/livekit.Egress/ListEgress'); assert.equal(JSON.parse(body).active, true); }
});
await check('the audit log names the test, and a database failure gives a plain error', async () => {
  good(); mode = 'normal';
  const { audit } = await (await load('lib/audit-log.ts')).auditLog();
  assert.equal(audit.find(({ action }) => action.endsWith('livekit_verified')).did, 'Tested the LiveKit connection: every check passed');
  await run('ALTER TABLE audit RENAME TO audit_away');
  try { const answer = await ask('POST'); assert.equal(answer.status, 503); assert.equal(answer.error, 'The LiveKit check is unavailable.'); }
  finally { await run('ALTER TABLE audit_away RENAME TO audit'); }
});
await check('no secret, address or stream detail is in any answer or log line', async () => {
  const everything = [...answers, ...logged].join('\n');
  for (const word of [KEY, SECRET, STREAM_KEY, ROOM, RTMP, 'EG_1', '127.0.0.1', 'invalid API key', 'invalid token', process.env.STREAM_KEY_ENCRYPTION_KEY]) assert.ok(!everything.includes(word), `found ${word.slice(0, 12)}`);
});

standIn.closeAllConnections(); standIn.close(); cleanUp();
console.log(failed ? `${failed} FAILED` : 'ALL PASS');
process.exit(failed ? 1 : 0);
