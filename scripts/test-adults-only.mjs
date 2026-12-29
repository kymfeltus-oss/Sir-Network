/* Adults only: nobody under 18 can make an account, and one that already belongs to somebody under 18 is on hold, whole.
   Run it with `npm run test:age`. SIR_TEST_POSTGRES works as in the others. */
import crypto from 'node:crypto';
import { cleanUp, engine, load, request, rows, run, token } from './lib/direct.mjs';

globalThis.fetch = async () => { throw new Error('This test sends nothing.'); };
let failures = 0;
const check = (name, ok, got = '') => { if (!ok) failures += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${String(JSON.stringify(got)).slice(0, 400)}`}`); };
const today = new Date();
/** The birth date of someone who turns 18 in `days` days. */
const born = (days) => new Date(Date.UTC(today.getUTCFullYear() - 18, today.getUTCMonth(), today.getUTCDate() + days)).toISOString().slice(0, 10);
const mark = Date.now() % 1e6, at = Math.floor(Date.now() / 1000);

await (await load('lib/db.ts')).ensureDatabaseSchema();
await (await load('lib/society.ts')).ensureSocietySchema();
const auth = await load('lib/auth.ts'), signup = await load('lib/signup.ts'), security = await load('lib/session-security.ts');
const outcome = async (work) => { try { return { status: 200, value: await work() }; } catch (error) { return { status: error.status ?? 0, message: error.message }; } };

/** An account that exists already, signed in, with whatever age is on file. */
async function person(name, { date = null, year = null, identity = true } = {}) {
  const handle = `${name}${mark}`, session = token(), refresh = token();
  const [{ id }] = await rows("INSERT INTO users(email,handle,name,password,created,birth_year) VALUES(?,?,?,'x',1,?) RETURNING id", `${handle}@example.test`, handle, name, year);
  await run('INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)', auth.hashSession(session), id, 9999999999);
  if (identity) {
    const [{ id: who }] = await rows("INSERT INTO identity_users(legacy_user_id,email,username,full_name,date_of_birth,account_status) VALUES(?,?,?,?,?,'active') RETURNING id", id, `${handle}@example.test`, handle, name, date);
    await run("INSERT INTO identity_sessions(session_id,user_id,device_fingerprint,device_name,refresh_token_hash,last_active_at,expires_at,is_revoked) VALUES(?,?,'','x',?,1,?,FALSE)", crypto.randomUUID(), who, auth.hashSession(refresh), 9999999999999);
  }
  return { id: Number(id), handle, refresh, session: request('/x', { cookie: `sir_session=${session}` }) };
}
const sees = async (req) => Boolean(await auth.currentUser(req));

try {
  // Making an account.
  const join = async (type, birthDate, extra = {}) => {
    const id = crypto.randomUUID(), n = crypto.randomInt(1e6, 9e6), contact = type === 'email' ? `new${n}@example.test` : `+1555${n}`;
    await run(`INSERT INTO signup_drafts(id,contact_type,contact_target,${type === 'email' ? 'email' : 'phone_number'},status,code_sent_at,created_at,updated_at,expires_at) VALUES(?,?,?,?,'verified',?,?,?,?)`, id, type, contact, contact, at, at, at, at + 3600);
    await signup.saveSignupPassword(id, `Tr1al-pass-${n}!`);
    const route = await load('app/api/auth/signup/complete/route.ts');
    const response = await route.POST(request('/x', { method: 'POST', body: { draftId: id, name: 'New Person', username: `new_${n}`, birthDate, termsAccepted: true, privacyAcknowledged: true, ...extra } }));
    return { status: response.status, body: await response.json(), cookie: response.headers.get('set-cookie'), made: (await rows('SELECT id FROM users WHERE handle=?', `new_${n}`)).length };
  };
  for (const type of ['email', 'phone']) {
    for (const [who, date] of [['turning 18 tomorrow', born(1)], ['aged 13', `${today.getUTCFullYear() - 13}-01-01`], ['aged 17', born(200)]]) {
      const r = await join(type, date); check(`${type}: ${who} is refused, and no account is made`, r.status === 400 && /at least 18/.test(r.body.detail ?? r.body.error ?? '') && !r.cookie && !r.made, r);
    }
    const r = await join(type, born(0)); check(`${type}: turning 18 today is welcome`, r.status === 201 && r.made === 1 && /sir_session/.test(r.cookie), r);
  }
  for (const [what, date] of [['no birth date', ''], ['a made-up one', '2001-02-31'], ['a year alone', '1990']]) { const r = await join('email', date); check(`${what} is refused`, r.status >= 400 && !r.made, r); }
  let r = await join('email', born(1), { age: 40, birth_year: 1980, birthYear: 1980, date_of_birth: '1980-01-01', adult: true });
  check('extra fields do not get around it', r.status === 400 && !r.made, r);
  const old = await load('app/api/register/route.ts');
  check('the old sign-up address stays closed', (await old.POST(request('/x', { method: 'POST', body: {} }))).status === 410);

  // An account that exists already.
  const teen = await person('teen', { date: born(1) }), teenYear = await person('teenyear', { year: today.getUTCFullYear() - 16, identity: false });
  const birthday = await person('birthday', { date: born(0) }), adult = await person('adult', { date: '1980-05-05', year: 1980 });
  const adultYear = await person('adultyear', { year: 1978 }), unknown = await person('unknown', { identity: false });
  await run('INSERT INTO coin_wallets(user_id,balance) VALUES(?,500)', teen.id).catch(() => undefined);
  const [{ id: post }] = await rows("INSERT INTO records(kind,owner,title,body,extra,visibility,state,created,updated) VALUES('post',?,'t','teen words','{}','public','published',1,1) RETURNING id", teen.id);
  const everything = async () => JSON.stringify([await rows('SELECT * FROM users WHERE id=?', teen.id), await rows('SELECT * FROM identity_users WHERE legacy_user_id=?', teen.id), await rows('SELECT * FROM coin_wallets WHERE user_id=?', teen.id).catch(() => []), await rows('SELECT * FROM records WHERE owner=?', teen.id), await rows('SELECT token FROM sessions WHERE user_id=?', teen.id)]);
  const before = await everything();
  for (const [name, who] of [['by birth date', teen], ['by birth year', teenYear]]) {
    check(`under 18 ${name}: an open session stops working`, !await sees(who.session));
    const again = await outcome(() => auth.createSession(who.id));
    check(`under 18 ${name}: signing in again is refused, and says why`, again.status === 403 && /18 and older/.test(again.message) && /deleted/.test(again.message), again);
  }
  check('the device session stops working too', !await sees(request('/x', { cookie: `sir_refresh=${teen.refresh}` })));
  const renewed = await outcome(() => security.rotateRefreshSessionWithRequest(teen.refresh, request('/x')));
  check('and cannot be renewed', renewed.status === 403, renewed);
  const { hiddenAccount } = await load('lib/suspension.ts');
  const hidden = async (who) => (await rows(`SELECT 1 AS ok FROM users u WHERE u.id=? AND ${hiddenAccount('u.id')}`, who.id)).length === 1;
  check('others do not see it', await hidden(teen) && await hidden(teenYear));
  await run("INSERT INTO records(kind,owner,title,body,extra,visibility,state,created,updated) VALUES('post',?,'t','adult words','{}','public','published',1,1)", adult.id);
  const list = await (await load('lib/sir.ts')).listRecords(await auth.currentUser(adult.session), new URLSearchParams()).catch((error) => error.message);
  check('nor its posts, while an adult\'s still show', !JSON.stringify(list).includes('teen words') && JSON.stringify(list).includes('adult words'), list);
  check('and nothing in it was changed or deleted', await everything() === before && post);
  for (const [name, who] of [['18 today', birthday], ['an adult', adult], ['an adult known by birth year', adultYear], ['an older account with no age on file', unknown]]) check(`${name}: still signed in, seen, and can sign in again`, await sees(who.session) && !await hidden(who) && (await outcome(() => auth.createSession(who.id))).status === 200);
  check('an adult\'s device session still works', await sees(request('/x', { cookie: `sir_refresh=${adult.refresh}` })));
  await run('UPDATE identity_users SET date_of_birth=? WHERE legacy_user_id=?', born(0), teen.id);
  check('on the 18th birthday it opens by itself', await sees(teen.session) && !await hidden(teen) && (await outcome(() => auth.createSession(teen.id))).status === 200);
} finally { cleanUp(); }
console.log(failures ? `\n${failures} FAILED on ${engine}` : `\nALL PASS on ${engine}`);
process.exit(failures ? 1 : 0);
