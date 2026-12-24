/* Pre-launch defects B, C and E, and the live event history. Run it with:
   node --experimental-transform-types --disable-warning=ExperimentalWarning scripts/test-prelaunch-defects.mjs
   SIR_TEST_POSTGRES=postgres://… runs it on a throwaway PostgreSQL that has the site's schema. */
import { createHash } from 'node:crypto';
import { cleanUp, engine, load, request, rows, run, token } from './lib/direct.mjs';

process.env.SIR_LIVE_PRIMARY_HLS_URL = 'https://feed.example.test/show.m3u8';
globalThis.fetch = async (url) => {
  if (String(url).startsWith('https://feed.example.test/')) return new Response('#EXTM3U\n');
  throw new Error(`These tests make no outside requests: ${url}`);
};

const { ensureDatabaseSchema } = await load('lib/db.ts');
const { hashSession } = await load('lib/auth.ts').then((auth) => auth.hashSession ? auth : load('lib/session-token.ts'));
const { ensureSocietySchema } = await load('lib/society.ts');
const { runGoLive, endBroadcast } = await load('lib/live/broadcast.ts');
const session = await load('lib/live/session.ts');
const events = (await load('app/api/live/events/route.ts')).GET;
const feed = (await load('app/api/live/feed/route.ts')).GET;
const live = (await load('app/api/live/session/route.ts')).GET;
const guest = await load('app/api/live/guest/route.ts');
const chat = (await load('app/api/live/chat/route.ts')).POST;
const ownerChat = (await load('app/api/owner/chat/route.ts')).PATCH;

let failures = 0;
const check = (name, ok, got = '') => { if (!ok) failures += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${typeof got === 'string' ? got : JSON.stringify(got)}`}`); };

await ensureDatabaseSchema();
await ensureSocietySchema();
const people = {};
for (const [name, admin] of [['host', 1], ['blocked', 0], ['declined', 0], ['late', 0], ['regular', 0], ['leaver', 0], ...[1, 2, 3, 4, 5, 6].map((n) => [`racer${n}`, 0])]) {
  const secret = token();
  const [{ id }] = await rows(`INSERT INTO users(email,handle,name,password,created,admin) VALUES(?,?,?,'x',1,${admin ? 'TRUE' : 'FALSE'}) RETURNING id`, `${name}@example.test`, name, name);
  await run('INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)', hashSession(secret), id, 9999999999);
  people[name] = { id, email: `${name}@example.test`, cookie: `sir_session=${secret}` };
}
const { host, blocked, declined, late, regular, leaver } = people;
const read = async (route, who) => { const response = await route(request('/api/x?after=1', { cookie: who?.cookie })); return { status: response.status, text: await response.text() }; };
const join = async (who, invite) => { const response = await guest.POST(request('/api/live/guest', { method: 'POST', cookie: who.cookie, body: { action: 'request', token: invite } })); return { status: response.status, body: await response.json() }; };
const invite = async () => (await session.createGuestInvite(host.email)).token;
const unused = async (link) => (await rows('SELECT accepted_at FROM live_session_invites WHERE token_hash=?', createHash('sha256').update(link).digest('hex')))[0].accepted_at === null;

try {
  check('the show starts', (await runGoLive('external_hls', host.email)).ok);
  const sessionId = (await rows("SELECT id FROM live_sessions WHERE status='live'"))[0].id;

  // The event history that viewers read.
  await session.updateChatSettings(host.email, { blockedKeywords: ['secretblockedword'], slowModeSeconds: 0 });
  const sent = await chat(request('/api/live/chat', { method: 'POST', cookie: regular.cookie, body: { body: 'remove-this-message' } }));
  const messageId = (await sent.json()).id;
  check('a member can chat', sent.status === 201);
  const hid = await ownerChat(request('/api/owner/chat', { method: 'PATCH', cookie: host.cookie, body: { id: messageId, messageId, hidden: true } }));
  check('the host hides the message', hid.status === 200 && Boolean((await rows('SELECT hidden FROM sir_live_chat_messages'))[0].hidden), await hid.clone().text());
  // A row as the site wrote them until now: it must not reach a viewer either.
  await session.publishLiveEvent(sessionId, 'live.chat.message', regular.id, null, { id: messageId, body: 'remove-this-message' });
  for (const [who, person] of [['a signed-out visitor', null], ['a member', regular]]) for (const [name, route] of [['events', events], ['feed', feed]]) {
    const answer = await read(route, person);
    check(`${name}: ${who} cannot read the blocked words`, answer.status === 200 && !answer.text.includes('secretblockedword'));
    check(`${name}: ${who} cannot read a removed message`, !answer.text.includes('remove-this-message'));
    check(`${name}: ${who} sees no account numbers`, !/"actorUserId":\d/.test(answer.text));
  }
  check('the host still gets the chat settings line', (await read(feed, host)).text.includes('live.chat.settings_changed'));

  // B and C: the same rules through an invite as through Request to join.
  await run('INSERT INTO live_chat_blocks(user_id,blocked_by,created) VALUES(?,?,1)', blocked.id, host.id);
  let link = await invite();
  let result = await join(blocked, link);
  check('B: a blocked account cannot join the line with an invite', result.status === 403, result);
  check('B: the refused invite is still unused', await unused(link));
  result = await join(declined, link);
  check('C: the same link still works for someone else', result.status === 201, result);
  await session.removeGuest(host.email, result.body.participant.id);
  link = await invite();
  result = await join(declined, link);
  check('C: someone just declined has to wait', result.status === 429 && await unused(link), result);
  await run('UPDATE live_session_participants SET removed_at=removed_at-121000 WHERE user_id=?', declined.id);
  check('C: after two minutes they can ask again', (await join(declined, link)).status === 201);
  link = await invite();
  const first = await join(leaver, link);
  await session.leaveGuest(leaver.id, first.body.participant.id);
  check('C: a guest who reloads the page comes straight back', (await join(leaver, link)).status === 201);
  for (let i = 0; i < 50; i += 1) await run("INSERT INTO live_session_participants(id,session_id,user_id,role,status,display_name,requested_at,updated_at) VALUES(?,?,NULL,'guest','requested','x',?,?)", `fill-${i}`, sessionId, Date.now(), Date.now());
  link = await invite();
  result = await join(late, link);
  check('C: a full line refuses an invite too', result.status === 409 && await unused(link), result);
  check('C: someone already in the full line keeps their place', (await join(declined, await invite().then(() => link))).status === 201);
  await run("DELETE FROM live_session_participants WHERE id LIKE 'fill-%'");

  // At the same moment.
  const racers = [1, 2, 3, 4, 5, 6].map((n) => people[`racer${n}`]);
  link = await invite();
  const claims = await Promise.all(racers.slice(0, 4).map((who) => join(who, link)));
  check('four accounts use one link at once: exactly one gets it', claims.map((claim) => claim.status).sort().join() === '201,409,409,409', claims.map((claim) => claim.status));
  await run("DELETE FROM live_session_participants WHERE role='guest'");
  const waiting = [];
  for (const who of racers) waiting.push((await join(who, await invite())).body.participant.id);
  const admitted = await Promise.allSettled(waiting.map((id) => session.admitGuest(host.email, id)));
  const onStage = Number((await rows("SELECT COUNT(*) AS n FROM live_session_participants WHERE role='guest' AND status IN ('admitted','connected')"))[0].n);
  check('six guests let in at once: only four fit on stage', onStage === 4 && admitted.filter((one) => one.status === 'fulfilled').length === 4, { onStage });

  // A members-only show between leaving the air and closing.
  await run("INSERT INTO society_live_gate(id,min_tier_rank,updated) VALUES('current',3,?) ON CONFLICT(id) DO UPDATE SET min_tier_rank=3,updated=excluded.updated", Math.floor(Date.now() / 1000));
  await run('UPDATE live_stream_state SET is_live=FALSE');
  await chat(request('/api/live/chat', { method: 'POST', cookie: host.cookie, body: { body: 'members-only-words' } }));
  check('members-only: the feed stays closed while the show is closing', !(await read(feed, null)).text.includes('members-only-words'));
  check('members-only: the session stays closed while the show is closing', !(await read(live, null)).text.includes('"hostUserId"'));
  await run('UPDATE live_stream_state SET is_live=TRUE');
  await endBroadcast(host.email);
  check('off air: the public session answer is empty', JSON.parse((await read(live, null)).text).session === null);
  check('off air: the public feed answer is offline', JSON.parse((await read(feed, null)).text).live === false);

  // Deleting an account.
  const { deleteAccount } = await load('lib/account-deletion.ts');
  await session.publishLiveEvent(sessionId, 'live.guest.requested', regular.id, null, { displayName: 'regular' });
  await deleteAccount((await rows('SELECT * FROM users WHERE id=?', regular.id))[0]);
  const kept = (await rows('SELECT payload FROM live_session_events')).map((row) => typeof row.payload === 'string' ? row.payload : JSON.stringify(row.payload)).join();
  check('a deleted account leaves no chat text or name in the event history', !kept.includes('remove-this-message') && !kept.includes('"regular"'));

  // E: the retired sign-up address.
  const retired = await load('app/api/register/route.ts').catch(() => null);
  check('E: the retired sign-up address has its own answer', Boolean(retired));
  if (retired) for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) check(`E: ${method} answers 410`, retired[method]?.().status === 410);
} finally { cleanUp(); }
console.log(failures ? `\n${failures} FAILED on ${engine}` : `\nALL PASS on ${engine}`);
process.exit(failures ? 1 : 0);
