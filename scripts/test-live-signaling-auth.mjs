// Who may send and read camera signaling. Runs on a disposable SQLite file, or a local PostgreSQL given in DATABASE_URL.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createTestAccount } from './lib/test-account.mjs';

const databaseUrl = process.env.DATABASE_URL || '';
if (databaseUrl && !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(databaseUrl).hostname)) throw new Error('Signaling tests refuse a PostgreSQL that is not local.');
const port = Number(process.env.SIR_TEST_PORT || 3142);
const baseUrl = `http://127.0.0.1:${port}`;
const dbPath = path.join(os.tmpdir(), `sir-signaling-${process.pid}-${Date.now()}.sqlite3`);
const runId = `${Date.now() % 1e9}${Math.floor(Math.random() * 1000)}`;
const password = 'Signaling-local-test-password1';
const results = [];

function check(label, ok, detail) {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${ok ? '' : ` -> ${JSON.stringify(detail)}`}`);
}

/** One statement on the test database. `?` placeholders on both kinds. */
let sql;
async function run(statement, values = []) {
  if (databaseUrl) {
    if (!sql) { const { default: postgres } = await import('postgres'); sql = postgres(databaseUrl, { max: 1, onnotice() {} }); }
    let index = 0;
    return sql.unsafe(statement.replace(/\?/g, () => `$${index += 1}`), values);
  }
  const database = new DatabaseSync(dbPath);
  try { database.exec('PRAGMA busy_timeout=8000'); return database.prepare(statement).all(...values); } finally { database.close(); }
}

async function request(route, { method = 'GET', cookie = '', key = '', body } = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (cookie) headers.cookie = cookie;
  if (key) headers['x-sir-viewer-key'] = key;
  const response = await fetch(`${baseUrl}${route}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const cookies = response.headers.getSetCookie().map(value => value.split(';', 1)[0]);
  return { status: response.status, json: await response.json().catch(() => null), cookies };
}

const send = (who, channel, senderId, targetId, payload, sessionId) => request('/api/live/signaling', { method: 'POST', ...who, body: { channel, senderId, targetId, payload, ...(sessionId ? { sessionId } : {}) } });
const read = (who, channel, targetId, sessionId) => request(`/api/live/signaling?channel=${encodeURIComponent(channel)}&targetId=${encodeURIComponent(targetId)}&after=0${sessionId ? `&sessionId=${encodeURIComponent(sessionId)}` : ''}`, who);
const holds = (result, text) => JSON.stringify(result.json?.signals ?? []).includes(text);
const uid = prefix => `${prefix}-${crypto.randomUUID()}`;
const visitor = () => ({ key: crypto.randomUUID() });

async function account(label) {
  const email = `${label}-${runId}@example.test`;
  const user = await createTestAccount({ baseUrl, dbPath, databaseUrl: databaseUrl || undefined, email, handle: `${label}_${runId}`.slice(0, 30), name: label, password });
  const login = await request('/api/login', { method: 'POST', body: { identifier: email, password } });
  assert.equal(login.status, 200, `login ${label}`);
  return { id: Number(user.id), email, cookie: login.cookies.find(value => value.startsWith('sir_session=')) };
}

async function member(user, rank) {
  const [society] = await run('SELECT id FROM creator_societies LIMIT 1');
  await run('DELETE FROM society_memberships WHERE user_id=?', [user.id]);
  if (rank) await run('INSERT INTO society_memberships(user_id,society_id,tier,tier_rank,status,rss_token,updated) VALUES(?,?,?,?,?,?,?)', [user.id, society.id, ['visitor', 'socialite', 'premier', 'founder'][rank], rank, 'active', crypto.randomUUID(), Math.floor(Date.now() / 1000)]);
}

async function gate(owner, rank) {
  assert.equal((await request('/api/society/live', { method: 'PUT', cookie: owner.cookie, body: { minTierRank: rank } })).status, 200, `gate ${rank}`);
}

/** Puts a host camera on air the way the camera page leaves the database. */
async function goLive(owner) {
  const session = uid('live');
  const publisherSession = uid('publisher');
  const channel = `sir-live-camera-${publisherSession}`;
  const now = Date.now();
  await run("UPDATE live_sessions SET status='ended'");
  await run('INSERT INTO live_sessions(id,host_user_id,title,status,media_architecture,started_at,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,0,?,?)', [session, owner.id, 'Signaling test', 'live', 'direct_p2p', now, now, now]);
  await run(`UPDATE live_stream_state SET is_live=${databaseUrl ? 'TRUE' : '1'},current_state='live',active_source='offline',publish_mode='browser_camera',publish_status='publishing',playback_status='ready',publisher_session_id=?,publisher_channel=?,publisher_session_expires_at=?,publisher_user_id=?,updated_by=? WHERE id='current_event'`, [publisherSession, channel, now + 600_000, owner.id, owner.email]);
  assert.equal((await request('/api/stream/direct-camera', { cookie: owner.cookie })).json.channel, channel, 'the camera is on air');
  return { session, publisherSession, channel, id: uid('owner-publisher') };
}

async function guestOnStage(owner, user) {
  const invite = await request('/api/owner/live/guests', { method: 'POST', cookie: owner.cookie, body: { ttlSeconds: 600 } });
  const asked = await request('/api/live/guest', { method: 'POST', cookie: user.cookie, body: { action: 'request', token: invite.json.token } });
  assert.equal(asked.status, 201, 'guest asks');
  return { ...asked.json.participant, id: asked.json.participant.id, channel: asked.json.participant.mediaChannel, publisherId: uid('guest-publisher') };
}
const guestAction = (owner, guest, action) => request(`/api/owner/live/guests/${guest.id}`, { method: 'PATCH', cookie: owner.cookie, body: { action } });

/** The messages one viewer and one publisher exchange to connect, with every step checked. */
async function handshake(label, viewer, publisher, { channel, publisherId, sessionId }) {
  const viewerId = uid('viewer');
  const tag = crypto.randomUUID();
  const ready = await send(viewer, channel, viewerId, null, { type: 'viewer-ready', viewerId });
  const seen = await read(publisher, channel, publisherId, sessionId);
  const offer = await send(publisher, channel, publisherId, viewerId, { type: 'offer', viewerId, publisherId, offerId: 'o', sdp: `offer-${tag}` }, sessionId);
  const got = await read(viewer, channel, viewerId);
  const answer = await send(viewer, channel, viewerId, publisherId, { type: 'answer', viewerId, publisherId, offerId: 'o', sdp: `answer-${tag}` });
  const ice = await send(viewer, channel, viewerId, publisherId, { type: 'ice', targetId: publisherId, senderId: viewerId, offerId: 'o', candidate: { candidate: `ice-${tag}` } });
  const back = await read(publisher, channel, publisherId, sessionId);
  const ok = [ready, seen, offer, got, answer, ice, back].every(result => result.status === 200) && holds(seen, viewerId) && holds(got, `offer-${tag}`) && holds(back, `answer-${tag}`) && holds(back, `ice-${tag}`);
  check(label, ok, { statuses: [ready, seen, offer, got, answer, ice, back].map(result => result.status), sawReady: holds(seen, viewerId), gotOffer: holds(got, `offer-${tag}`), gotAnswer: holds(back, `answer-${tag}`) });
  return { viewerId, tag };
}

/** Everything `attacker` might try on a channel where `victim` is connected to `publisher`. */
async function attack(label, attacker, victim, publisher, { channel, publisherId, sessionId }) {
  const { viewerId, tag } = await handshake(`${label}: the real viewer connects`, victim, publisher, { channel, publisherId, sessionId });
  const mine = uid('viewer');
  const forged = `forged-${tag}`;

  const stolen = await read(attacker, channel, viewerId);
  check(`${label}: cannot read another viewer's messages`, stolen.status === 403 && !holds(stolen, tag), { status: stolen.status, leaked: holds(stolen, tag) });
  for (const sid of [undefined, sessionId]) {
    const inbox = await read(attacker, channel, publisherId, sid);
    check(`${label}: cannot read the publisher's messages${sid ? ' with its session id' : ''}`, !holds(inbox, tag) && !holds(inbox, viewerId), { status: inbox.status });
  }
  const own = await read(attacker, channel, mine);
  check(`${label}: own inbox shows no other viewer`, own.status === 200 && !holds(own, viewerId) && !holds(own, tag), { status: own.status });
  for (const target of ['publisher', '@publisher', `@publisher:${publisherId}`, 'sir-diagnostics']) {
    const inbox = await read(attacker, channel, target);
    check(`${label}: cannot read reserved name ${target.split(':')[0]}${target.includes(':') ? ':id' : ''}`, inbox.status === 403 && !holds(inbox, tag), { status: inbox.status });
  }

  const attempts = [
    ['send as another viewer', viewerId, publisherId, { type: 'answer', viewerId, publisherId, offerId: 'o', sdp: forged }],
    ['name another viewer inside the message', mine, publisherId, { type: 'answer', viewerId, publisherId, offerId: 'o', sdp: forged }],
    ['add another viewer\'s network route', mine, publisherId, { type: 'ice', senderId: viewerId, targetId: publisherId, candidate: { candidate: forged } }],
    ['ask to connect as another viewer', mine, null, { type: 'viewer-ready', viewerId, forged }],
    ['offer video as the publisher', publisherId, viewerId, { type: 'offer', viewerId, publisherId, sdp: forged }],
    ['offer video under its own name', mine, viewerId, { type: 'offer', viewerId, publisherId: mine, sdp: forged }],
    ['say the publisher left', publisherId, null, { type: 'publisher-offline', publisherId, forged }],
    ['say the publisher restarted', mine, null, { type: 'publisher-online', publisherId: mine, forged }],
    ['send an unknown message', mine, viewerId, { type: 'something-else', forged }],
  ];
  for (const [name, senderId, targetId, payload] of attempts) for (const sid of [undefined, sessionId]) {
    const sent = await send(attacker, channel, senderId, targetId, payload, sid);
    check(`${label}: cannot ${name}${sid ? ' with the publisher session id' : ''}`, [400, 403].includes(sent.status), { status: sent.status });
  }
  // Allowed words, wrong address: a viewer's message must never land in another viewer's inbox.
  await send(attacker, channel, mine, viewerId, { type: 'ice', targetId: viewerId, senderId: mine, candidate: { candidate: forged } });
  check(`${label}: nothing forged reached the victim`, !holds(await read(victim, channel, viewerId), forged));
  const inbox = await read(publisher, channel, publisherId, sessionId);
  check(`${label}: nothing forged reached the publisher`, !holds(inbox, forged), {});
  check(`${label}: the real viewer still works`, (await read(victim, channel, viewerId)).status === 200);
}

let server;
async function start() {
  if (await fetch(`${baseUrl}/api/health`).then(() => true, () => false)) throw new Error(`Port ${port} is in use. Set SIR_TEST_PORT to a free one.`);
  server = spawn(process.execPath, [path.join('node_modules', 'next', 'dist', 'bin', 'next'), 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
    env: { ...process.env, NODE_ENV: 'test', SKIP_TEST_EMAILS: '1', DEV_AUTH_BYPASS: '0', SIR_LOCAL_AUTH_BYPASS: '0', SIR_DB: dbPath, DATABASE_URL: databaseUrl, DATABASE_URL_DATABASE_URL: '', DATABASE_URL_POSTGRES_URL: '', POSTGRES_URL: '', VERCEL: '', VERCEL_ENV: '', RESEND_API_KEY: '', TWILIO_ACCOUNT_SID: '', LIVEKIT_URL: '', LIVEKIT_API_KEY: '', LIVEKIT_API_SECRET: '' },
    stdio: 'ignore', windowsHide: true,
  });
  for (let i = 0; i < 80; i += 1) {
    try { if ((await fetch(`${baseUrl}/api/health`)).status === 200) return; } catch { /* starting */ }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error('Local server did not start.');
}

try {
  await start();
  const people = [];
  for (const label of ['owner', 'admin', 'alice', 'bob', 'carol', 'g1', 'g2', 'g3', 'g4', 'g5']) people.push(await account(label));
  const [owner, admin, alice, bob, carol, ...guests] = people;
  await run(`UPDATE users SET role='owner',admin=${databaseUrl ? 'TRUE' : '1'} WHERE id=?`, [owner.id]);
  await run("UPDATE users SET role='admin' WHERE id=?", [admin.id]);
  // Both make the app create the rows the test then fills in.
  await request('/api/society/live', { cookie: owner.cookie });
  assert.equal((await request('/api/stream/direct-camera')).status, 200, 'live state');
  await gate(owner, 0);
  let live = await goLive(owner);
  const host = () => ({ channel: live.channel, publisherId: live.id, sessionId: live.publisherSession });

  // Public live: signed-out visitors, signed-in viewers, and each against the other.
  await attack('public, signed out', visitor(), visitor(), owner, host());
  await attack('public, signed in', alice, bob, owner, host());
  await attack('public, signed out against signed in', visitor(), alice, owner, host());
  await attack('public, another admin', admin, visitor(), owner, host());

  // A visitor whose browser sends no page key is told apart by the cookie the server gives it.
  const first = uid('viewer');
  const started = await send({}, live.channel, first, null, { type: 'viewer-ready', viewerId: first });
  const cookie = started.cookies.find(value => value.startsWith('sir_live_viewer=')) || '';
  check('cookie-only visitor: keeps its place', started.status === 200 && (await read({ cookie }, live.channel, first)).status === 200, started);
  check('cookie-only visitor: a visitor without the cookie is refused', (await read({}, live.channel, first)).status === 403);

  // Signing in on another tab changes the account cookie but not the page.
  const page = visitor();
  const watching = await handshake('sign in while watching: connects', page, owner, host());
  check('sign in while watching: same page keeps its place', (await read({ ...page, cookie: carol.cookie }, live.channel, watching.viewerId)).status === 200);
  check('sign in while watching: the account on another page does not', (await read({ ...visitor(), cookie: carol.cookie }, live.channel, watching.viewerId)).status === 403);

  // A viewer that went silent is closed by the publisher. Its name must not become free for someone else.
  const silent = await handshake('silent viewer: connects', visitor(), owner, host());
  await run('UPDATE live_signal_peers SET last_seen=? WHERE viewer_id=?', [Date.now() - 60_000, silent.viewerId]);
  await new Promise(resolve => setTimeout(resolve, 4_200));
  const closed = await read(owner, live.channel, live.id, live.publisherSession);
  check('silent viewer: publisher is told once', closed.json?.revokedViewerIds?.includes(silent.viewerId) && !(await read(owner, live.channel, live.id, live.publisherSession)).json?.revokedViewerIds?.includes(silent.viewerId), closed.json?.revokedViewerIds);
  const taken = await read(visitor(), live.channel, silent.viewerId);
  check('silent viewer: name cannot be taken over', taken.status === 403 && !holds(taken, silent.tag), { status: taken.status, leaked: holds(taken, silent.tag) });

  // Members-only live.
  await gate(owner, 2);
  await member(alice, 2); await member(bob, 2); await member(carol, 1);
  await attack('members only', alice, bob, owner, host());
  for (const [label, who] of [['signed out', visitor()], ['lower level', carol]]) {
    const id = uid('viewer');
    check(`members only, ${label}: refused`, (await read(who, live.channel, id)).status === 403 && (await send(who, live.channel, id, null, { type: 'viewer-ready', viewerId: id })).status === 403);
  }
  const lapsing = await handshake('membership ends while watching: connects', bob, owner, host());
  await member(bob, 0);
  check('membership ends while watching: refused at once', (await read(bob, live.channel, lapsing.viewerId)).status === 403 && (await send(bob, live.channel, lapsing.viewerId, live.id, { type: 'ice', targetId: live.id, senderId: lapsing.viewerId, candidate: {} })).status === 403);
  await member(bob, 2);

  // Four guests on stage, one still waiting. Nobody but the admitted guest publishes on a guest channel.
  const stage = [];
  for (const user of guests.slice(0, 4)) { const guest = await guestOnStage(owner, user); assert.equal((await guestAction(owner, guest, 'admit')).status, 200, 'admit'); stage.push({ user, ...guest }); }
  const waiting = await guestOnStage(owner, guests[4]);
  check('waiting guest: cannot be admitted to a full stage', (await guestAction(owner, waiting, 'admit')).status === 409);
  check('waiting guest: cannot publish or read', (await send(guests[4], waiting.channel, waiting.publisherId, null, { type: 'publisher-online', publisherId: waiting.publisherId }, live.session)).status === 403 && (await read(guests[4], waiting.channel, waiting.publisherId, live.session)).status === 403);
  const asGuest = guest => ({ channel: guest.channel, publisherId: guest.publisherId, sessionId: live.session });
  for (const [index, guest] of stage.entries()) await handshake(`guest ${index + 1} of 4: a member connects`, alice, guest.user, asGuest(guest));
  await handshake('guest: watches the host', stage[0].user, owner, host());
  await handshake('guest: watches another guest', stage[0].user, stage[1].user, asGuest(stage[1]));
  await attack('viewer against a guest', alice, bob, stage[0].user, asGuest(stage[0]));
  await attack('guest against another guest', stage[1].user, bob, stage[0].user, asGuest(stage[0]));
  await attack('guest against the host', stage[1].user, bob, owner, host());
  await attack('host account as a viewer of a guest', owner, bob, stage[0].user, asGuest(stage[0]));
  check('host session id does not open a guest channel', (await send(owner, stage[0].channel, live.id, null, { type: 'publisher-offline', publisherId: live.id }, live.publisherSession)).status === 403);

  // Removal.
  await guestAction(owner, stage[0], 'remove');
  const removedSend = await send(stage[0].user, stage[0].channel, stage[0].publisherId, null, { type: 'publisher-online', publisherId: stage[0].publisherId }, live.session);
  check('removed guest: cannot publish, read, or watch', removedSend.status === 403 && (await read(stage[0].user, stage[0].channel, stage[0].publisherId, live.session)).status === 403 && (await read(stage[0].user, live.channel, uid('viewer'))).status === 403);
  check('removed guest: viewers cannot use the closed channel', (await read(alice, stage[0].channel, uid('viewer'))).status === 403);

  // Another admin editing the live leaves the camera connected.
  const edit = await request('/api/owner/broadcast', { method: 'PATCH', cookie: admin.cookie, body: { title: 'Edited', headliner: 'Someone' } });
  check('another admin edits the live', edit.status === 200, edit);
  await handshake('another admin edits the live: camera still works', alice, owner, host());

  // Publisher reload on the same session, then a new broadcast.
  const reloaded = { ...host(), publisherId: uid('owner-publisher') };
  await handshake('host page reloads: viewers connect again', alice, owner, reloaded);
  const old = live;
  const before = await handshake('old broadcast: connects', alice, owner, host());
  live = await goLive(owner);
  const late = await send(alice, old.channel, before.viewerId, old.id, { type: 'answer', viewerId: before.viewerId, publisherId: old.id, sdp: 'late' });
  check('new broadcast: old channel is closed to viewers and the old camera', late.status === 403 && (await read(alice, old.channel, before.viewerId)).status === 403 && (await read(owner, old.channel, old.id, old.publisherSession)).status === 403);
  const fresh = await read(owner, live.channel, live.id, live.publisherSession);
  check('new broadcast: nothing carried over', fresh.status === 200 && fresh.json.signals.length === 0, fresh.json);
  check('new broadcast: old guest pass is refused', (await send(stage[1].user, stage[1].channel, stage[1].publisherId, null, { type: 'publisher-online', publisherId: stage[1].publisherId }, old.session)).status === 403);
  check('new broadcast: old session id cannot publish', (await send(owner, live.channel, old.id, null, { type: 'publisher-offline', publisherId: old.id }, old.publisherSession)).status === 403);
  await gate(owner, 0);
  await handshake('new broadcast: viewers connect', visitor(), owner, host());

  // Many viewers at once.
  const crowd = await Promise.all(Array.from({ length: 30 }, async () => {
    const who = visitor(); const viewerId = uid('viewer');
    const [sent, polled] = await Promise.all([send(who, live.channel, viewerId, null, { type: 'viewer-ready', viewerId }), read(who, live.channel, viewerId)]);
    return { who, viewerId, ok: sent.status === 200 && polled.status === 200 };
  }));
  await Promise.all(crowd.map(({ viewerId }) => send(owner, live.channel, live.id, viewerId, { type: 'offer', viewerId, publisherId: live.id, sdp: `for-${viewerId}` }, live.publisherSession)));
  const inboxes = await Promise.all(crowd.map(({ who, viewerId }) => read(who, live.channel, viewerId)));
  check('30 viewers at once: each gets only its own offer', crowd.every(entry => entry.ok) && inboxes.every((inbox, index) => inbox.json.signals.filter(signal => signal.payload.type === 'offer').length === 1 && holds(inbox, `for-${crowd[index].viewerId}`)));

  const contested = uid('viewer');
  const race = await Promise.all(Array.from({ length: 12 }, () => read(visitor(), live.channel, contested)));
  check('12 strangers claim one name at once: one wins', race.filter(result => result.status === 200).length === 1, race.map(result => result.status));

  const passed = results.filter(Boolean).length;
  console.log(JSON.stringify({ status: passed === results.length ? 'PASS' : 'FAIL', mode: databaseUrl ? 'postgres' : 'sqlite', passed, failed: results.length - passed }));
  if (passed !== results.length) process.exitCode = 1;
} finally {
  server?.kill();
  await sql?.end();
  if (!databaseUrl) await fsp.rm(dbPath, { force: true }).catch(() => {});
}
