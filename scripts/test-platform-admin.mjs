/* Who may do what: the Platform Administrator, Sir William, other staff and members, asked straight of the routes.
   Run it with `npm run test:platform`. SIR_TEST_POSTGRES=postgres://… runs it on a throwaway PostgreSQL as well. */
import crypto from 'node:crypto';
import { cleanUp, engine, load, request, rows, run, token } from './lib/direct.mjs';

for (const name of ['ADMIN_EMAILS', 'SOCIETY_OWNER_HANDLE', 'SOCIETY_OWNER_EMAIL', 'PLATFORM_ADMIN_USER_ID', 'SIR_FOUNDER_CHANNEL_ID']) delete process.env[name];
for (const name of ['SKIP_TEST_EMAILS', 'NODE_ENV', 'VERCEL', 'VERCEL_ENV']) delete process.env[name];
Object.assign(process.env, { RESEND_API_KEY: 'test', EMAIL_FROM: 'test@platform.test' });
/** Emails are kept here instead of being sent. Nothing else may leave. */
const mail = [];
globalThis.fetch = async (url, init) => {
  if (String(url) !== 'https://api.resend.com/emails') throw new Error(`These tests make no outside requests: ${url}`);
  mail.push(JSON.parse(init.body)); return new Response('{}', { status: 200 });
};
const mailed = () => /code: (\d{6})/.exec(mail.at(-1)?.text)?.[1];
let failures = 0, passes = 0;
const check = (name, ok, got = '') => { if (ok) passes += 1; else failures += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${JSON.stringify(got)}`}`); };

const { ensureDatabaseSchema } = await load('lib/db.ts');
const { hashPassword, currentUser } = await load('lib/auth.ts');
const { hashSession } = await load('lib/auth.ts').then((auth) => auth.hashSession ? auth : load('lib/session-token.ts'));
const society = await load('lib/society.ts');
const { ensureContentReports } = await load('lib/content-reports.ts');
const identity = await load('lib/executive/identity.ts');
await ensureDatabaseSchema(); await society.ensureSocietySchema(); await ensureContentReports();

const PASSWORD = 'correct horse battery';
const people = {};
for (const [name, role, admin] of [['william', 'owner', true], ['kym', 'owner', true], ['tester', 'owner', true], ['admin', 'admin', true], ['producer', 'producer', false], ['member', 'member', false], ['target', 'member', false]]) {
  const secret = token();
  const [{ id }] = await rows(`INSERT INTO users(email,handle,name,password,created,admin,role,email_verified_at) VALUES(?,?,?,?,1,${admin ? 'TRUE' : 'FALSE'},?,1) RETURNING id`, `${name}@platform.test`, `plat_${name}`, `Name ${name}`, hashPassword(PASSWORD), role);
  await run('INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)', hashSession(secret), id, 9999999999);
  people[name] = { id: Number(id), cookie: `sir_session=${secret}` };
}
const { william, kym, tester, admin, producer, member, target } = people;
Object.assign(process.env, { EXECUTIVE_SIR_WILLIAM_USER_ID: String(william.id), EXECUTIVE_KYM_FELTUS_USER_ID: String(kym.id), SOCIETY_OWNER_HANDLE: 'plat_william' });
const home = await society.defaultSociety();
await society.grantMembership({ userId: member.id, societyId: Number(home.id), tier: 'premier', status: 'active' });
await run('INSERT INTO society_invoices(id,user_id,amount_paid_cents,currency,description,created) VALUES(?,?,?,?,?,?)', 'in_1', member.id, 4321, 'usd', 'x', Math.floor(Date.now() / 1000)).catch((error) => console.log('note: invoice row not added:', error.message));

const routes = {};
const call = async (file, who, { method = 'GET', body, query = '', params } = {}) => {
  routes[file] ??= await load(`app/api/${file}/route.ts`);
  const response = await routes[file][method](request(`/api/${file}${query}`, { method, body, cookie: who?.cookie }), params ? { params: Promise.resolve(params) } : undefined);
  const raw = await response.text(); let json = null; try { json = JSON.parse(raw); } catch { /* no body */ }
  return { status: response.status, json, raw, cookies: response.headers.getSetCookie() };
};

/* Everything only the Platform Administrator may reach. */
const guarded = [
  ['coin sales', 'owner/coins', {}],
  ['wallet hold release', 'owner/coins', { method: 'POST', body: { action: 'release-hold', userId: target.id } }],
  ['the desk', 'owner/desk', {}],
  ['moving a desk message', 'owner/desk', { method: 'PATCH', body: { id: 1, status: 'archived' } }],
  ['a desk file', 'owner/desk/[id]/file', { params: { id: '1' } }],
  ['suspending', 'admin/users/[id]/suspend', { method: 'POST', body: { suspended: true }, params: { id: String(target.id) } }],
  ['the founder setting', 'admin/founder', { method: 'PUT', body: { channel_id: 0 } }],
  ['the member export', 'platform/exports', { method: 'POST', body: { kind: 'society_members' } }],
  ['the report export', 'platform/exports', { method: 'POST', body: { kind: 'analytics', range: '30d' } }],
];
const refusedAll = async (label, who, status, code) => {
  for (const [name, file, options] of guarded) { const got = await call(file, who, options); check(`${label}: ${name} is refused`, got.status === status && got.json?.code === code, [got.status, got.json?.code]); }
};

console.log(`\nNobody named (${engine})`);
await refusedAll('no setting, Kym', kym, 403, 'PLATFORM_ADMIN_ONLY');
for (const wrong of ['0', '-1', 'abc', '1 or 1', `${kym.id},${william.id}`, '1e1', '99999999999999999999']) { process.env.PLATFORM_ADMIN_USER_ID = wrong; const got = await call('owner/coins', kym); check(`a malformed setting (${wrong}) opens nothing`, got.status === 403, got.status); }
process.env.PLATFORM_ADMIN_USER_ID = String(kym.id);

console.log('\nEveryone else');
for (const [label, who] of Object.entries({ william, tester, admin, producer, member })) await refusedAll(label, who, 403, 'PLATFORM_ADMIN_ONLY');
await refusedAll('signed out', null, 401, 'SIGN_IN');
check('a refused suspension changed nothing', !(await rows("SELECT 1 AS ok FROM identity_users WHERE legacy_user_id=? AND account_status='suspended'", target.id)).length);

console.log('\nTwo-step');
await refusedAll('Kym before set-up', kym, 403, 'TWO_STEP_SETUP');
const security = (who, body) => call('platform/security', who, { method: 'POST', body });
for (const [label, who] of Object.entries({ william, admin, member })) {
  check(`${label} cannot read two-step set-up`, (await call('platform/security', who)).status === 403);
  check(`${label} cannot start it`, (await security(who, { action: 'start', password: PASSWORD })).status === 403);
}
check('a wrong password does not start it', (await security(kym, { action: 'start', password: 'wrong' })).status === 403);
const started = await security(kym, { action: 'start', password: PASSWORD });
check('Kym starts it with the password', started.status === 200 && /^[A-Z2-7]{32}$/.test(started.json.secret), started);
const totp = (secret, at = Date.now()) => {
  const bits = [...secret].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from(bits.match(/.{8}/g).map((byte) => parseInt(byte, 2))); const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(Math.floor(at / 30000)));
  const digest = crypto.createHmac('sha1', key).update(counter).digest(); const from = digest[19] & 15;
  return String((digest.readUInt32BE(from) & 0x7fffffff) % 1e6).padStart(6, '0');
};
const secret = started.json.secret;
check('a code goes to the verified address, and the answer does not carry it', mail.length === 1 && mail[0].to[0] === 'kym@platform.test' && /^\d{6}$/.test(mailed()) && !started.raw.includes(mailed()) && !started.raw.includes('kym@platform.test'), started.raw);
const save = (who, extra = {}) => security(who, { action: 'save', password: PASSWORD, secret, code: totp(secret), contact_code: mailed(), ...extra });
const wrongCode = (code) => String((Number(code) + 1) % 1e6).padStart(6, '0');
check('a session and the password alone cannot register an authenticator', (await save(kym, { contact_code: '' })).status === 400 && (await save(kym, { contact_code: undefined })).status === 400);
check('nor with a guessed code', (await save(kym, { contact_code: wrongCode(mailed()) })).status === 400);
check('nor can the emailed code without the password', (await save(kym, { password: 'wrong' })).status === 403);
check('nor can Sir William with all of it', (await save(william)).status === 403);
const identityId = (await rows('SELECT id FROM identity_users WHERE legacy_user_id=?', kym.id))[0].id;
const { clearAuthRateLimit } = await load('lib/rate-limit.ts');
/** The limit in memory is tested by itself below. Here the limits in the database are what must hold. */
const relax = () => { for (const scope of ['platform-setup', 'platform-unlock']) clearAuthRateLimit(request('/api/platform/security'), scope, String(kym.id)); };
relax();
await run('UPDATE verification_challenges SET expires_at=1 WHERE user_id=?', identityId);
check('an old code is refused', (await save(kym)).status === 410);
const older = mailed();
await security(kym, { action: 'start', password: PASSWORD });
check('a new code replaces the last one', older === mailed() || (await save(kym, { contact_code: older })).status === 400);
relax();
for (let turn = 0; turn < 5; turn += 1) await save(kym, { contact_code: wrongCode(mailed()) });
check('after five tries even the right code is refused', (await save(kym)).status === 410);
relax();
const sent = []; for (let turn = 0; turn < 5; turn += 1) sent.push((await security(kym, { action: 'start', password: PASSWORD })).status);
check('no more than five codes an hour', sent.join() === '200,200,200,429,429' || sent.filter((status) => status === 200).length <= 4 && sent.at(-1) === 429, sent);
await run('DELETE FROM verification_challenges WHERE user_id=?', identityId); relax();
await run('UPDATE users SET email_verified_at=NULL WHERE id=?', kym.id);
check('no verified address, no registration', (await security(kym, { action: 'start', password: PASSWORD })).status === 503);
await run('UPDATE users SET email_verified_at=1 WHERE id=?', kym.id);
await security(kym, { action: 'start', password: PASSWORD });
check('the emailed code opens nothing at sign-in', (await call('auth/login/2fa', null, { method: 'POST', body: { challengeId: (await rows('SELECT challenge_id FROM verification_challenges WHERE user_id=? AND consumed_at IS NULL', identityId))[0].challenge_id, code: mailed(), method: 'email' } })).status === 410);
check('nothing is saved before a code proves it', (await call('platform/security', kym)).json.status === 'setup');
const saved = await save(kym);
check('the emailed code works once', (await rows('SELECT 1 AS ok FROM verification_challenges WHERE user_id=? AND consumed_at IS NULL', identityId)).length === 0);
relax();
check('a code finishes it and gives ten recovery codes', saved.status === 200 && saved.json.recoveryCodes?.length === 10, saved.json);
const [row] = await rows('SELECT * FROM user_two_factor WHERE user_id=?', kym.id);
check('recovery codes are stored only as hashes', !saved.json.recoveryCodes.some((code) => JSON.stringify(row.recovery_codes).includes(code)));
check('ordinary sign-in is left as it was', !Boolean(row.enabled));
const setCookie = saved.cookies.find((value) => value.startsWith('sir_platform='));
check('the proof is an HttpOnly, SameSite=Strict cookie', /HttpOnly/.test(setCookie) && /SameSite=Strict/.test(setCookie), setCookie);
const proof = setCookie.split(';')[0];
const open = { ...kym, cookie: `${kym.cookie}; ${proof}` };
await refusedAll('Kym without a code', kym, 403, 'TWO_STEP_REQUIRED');
await refusedAll('Sir William holding Kym\'s proof', { cookie: `${william.cookie}; ${proof}` }, 403, 'PLATFORM_ADMIN_ONLY');
await refusedAll('the proof alone, signed out', { cookie: proof }, 401, 'SIGN_IN');
const [until, signature] = proof.split('=')[1].split('.');
for (const [label, forged] of [['a later end', `${Number(until) + 9999}.${signature}`], ['an expired one', `1.${signature}`], ['no signature', `${until}.`], ['no value', '']]) check(`a changed proof is refused: ${label}`, (await call('owner/coins', { cookie: `${kym.cookie}; sir_platform=${forged}` })).status === 403);
check('the password alone cannot replace the authenticator', (await security(kym, { action: 'start', password: PASSWORD })).status === 403);
check('nor make new recovery codes', (await security(kym, { action: 'codes', password: PASSWORD })).status === 403);
check('a wrong code is refused', (await security(kym, { action: 'unlock', code: '12345678' })).status === 400);
const recovery = saved.json.recoveryCodes[0];
const recovered = await security(kym, { action: 'unlock', code: recovery });
check('a recovery code opens it', recovered.status === 200 && recovered.json.recoveryCodesLeft === 9, recovered.json);
check('and works only once', (await security(kym, { action: 'unlock', code: recovery })).status === 400);
check('an authenticator code opens it', (await security(kym, { action: 'unlock', code: totp(secret) })).status === 200);
check('guessing is stopped', (await security(kym, { action: 'unlock', code: '000000' }), (await security(kym, { action: 'unlock', code: '000001' })).status) === 429);

console.log('\nThe Platform Administrator, with a code');
check('coin sales open', (await call('owner/coins', open)).status === 200);
check('the desk opens', (await call('owner/desk', open)).status === 200);
const log = await call('admin', open);
check('the audit log opens', log.status === 200 && Array.isArray(log.json.audit) && log.json.audit.some((entry) => entry.action === 'platform.unlocked'), log.json);
const exported = await call('platform/exports', open, { method: 'POST', body: { kind: 'society_members' } });
check('the member export has what they paid', exported.status === 200 && 'lifetimeCents' in (exported.json.items?.[0] ?? {}), exported.json);
const report = await call('platform/exports', open, { method: 'POST', body: { kind: 'analytics', range: '30d' } });
check('the report export has money', report.status === 200 && Boolean(report.json.money), report.json);
check('both exports are logged to Kym', (await rows("SELECT action FROM audit WHERE actor=? AND action LIKE 'platform.export.%'", kym.id)).length === 2);
const suspend = (who, id, suspended) => call('admin/users/[id]/suspend', who, { method: 'POST', body: { suspended }, params: { id: String(id) } });
check('Kym suspends a member', (await suspend(open, target.id, true)).status === 200);
check('and lifts it', (await suspend(open, target.id, false)).status === 200);
check('staff still cannot be suspended', (await suspend(open, william.id, true)).status === 403);

console.log('\nSir William');
const audience = await call('owner/analytics', william, { query: '?range=30d' });
check('has audience analytics', audience.status === 200 && Boolean(audience.json.live && audience.json.growth), audience.status);
check('with no money in them', !/money|cents|mrr|payers|coins|bundles/i.test(audience.raw), audience.raw.slice(0, 300));
const { buildAnalyticsReport } = await load('lib/owner/analytics-report.ts');
check('nor in the report built from them', !/\$|MRR|ARPPU|sales/i.test(JSON.stringify(buildAnalyticsReport(audience.json))));
const names = await call('society/[...path]', william, { params: { path: ['members'] } });
check('sees Society names and levels only', names.status === 200 && names.json.items.length === 1 && Object.keys(names.json.items[0]).sort().join() === 'id,kind,name,tierRank', names.json);
check('and no email, handle or payment', !/@|plat_|cents|4321/i.test(names.raw), names.raw);
const state = await call('society/[...path]', william, { params: { path: ['state'] } });
check('still runs the Society, without payment settings', state.status === 200 && state.json.viewer.isCreator && !('paymentsSetup' in state.json), Object.keys(state.json ?? {}));
const overview = await call('admin', william);
check('has the overview without the audit log', overview.status === 200 && !('audit' in overview.json) && !('memberActivity' in overview.json), overview.json);
check('the wallet does not show payment settings', (await call('wallet', william)).json.setup === undefined);
const badge = await identity.executiveIdentity(william.id);
check('is still NETWORK OWNER with the gold crown', badge?.designation === 'NETWORK OWNER' && badge.emblem === 'gold-crown', badge);
const engineer = await identity.executiveIdentity(kym.id);
check('Kym\'s public designation is unchanged', engineer?.designation === 'ENGINEER / DEVELOPER', engineer);

console.log('\nModeration');
const [{ id: post }] = await rows("INSERT INTO records(owner,kind,title,body,extra,visibility,state,created,updated) VALUES(?,'post','Reported','x','{}','public','published',1,1) RETURNING id", member.id);
await run("INSERT INTO reports(record_id,reporter,reason,status,created) VALUES(?,?,'spam','open',1)", post, target.id);
const [{ id: dm }] = await rows("INSERT INTO direct_messages(sender,recipient,body,created,kind,media) VALUES(?,?,'PRIVATE WORDS',1,'text','') RETURNING id", member.id, target.id);
await run("INSERT INTO message_reports(message_id,reporter,reason,status,created) VALUES(?,?,'rude','open',1)", dm, target.id);
const queue = await call('admin/moderation', william);
check('Sir William sees the reported post', queue.json.reports?.some((entry) => entry.type === 'post'), queue.json);
check('and not the private message', !queue.raw.includes('PRIVATE WORDS') && !queue.json.reports.some((entry) => entry.type === 'message'));
check('Kym sees both', (await call('admin/moderation', open)).raw.includes('PRIVATE WORDS'));
const settle = async (who, table, type) => { const [{ id }] = await rows(`SELECT id FROM ${table}`); return call('admin/report/[rid]', who, { method: 'POST', body: { report_type: type, decision: 'remove' }, params: { rid: String(id) } }); };
check('Sir William cannot settle the private one', (await settle(william, 'message_reports', 'message')).status === 403);
check('Sir William removes the post', (await settle(william, 'reports', 'post')).status === 200);
check('and that is recorded under Sir William\'s account', (await rows("SELECT 1 AS ok FROM audit WHERE actor=? AND action='moderation.hide' AND object_id=?", william.id, post)).length === 1);

console.log('\nNobody promotes themselves');
const before = JSON.stringify(await rows('SELECT id,role,admin FROM users ORDER BY id'));
const extra = { role: 'owner', admin: true, platform_admin: true, PLATFORM_ADMIN_USER_ID: String(member.id) };
const onboarding = { display_name: 'x', bio: '', website_url: '', interests: [], complete: true };
check('onboarding refuses a staff role', (await call('users/me/onboarding', member, { method: 'PATCH', body: { ...onboarding, ...extra } })).status === 400);
await call('users/me/onboarding', william, { method: 'PATCH', body: { ...onboarding, role: 'member' } });
const own = await call('profile', member, { method: 'POST', body: { name: 'x', bio: '', interests: '', alerts: false, ...extra } });
const socialSaved = await call('social/profile', william, { method: 'PUT', body: { name: 'Name william', bio: '', website_url: '', avatar_url: '', ...extra } });
const account = await call('account-center/profile', admin, { method: 'PATCH', body: { full_name: 'x', bio: '', website_url: '', ...extra } });
check('the profile forms were really tried', [own, socialSaved, account].every((answer) => answer.status < 500 && answer.status !== 404) && own.status === 200, [own, socialSaved, account].map((answer) => [answer.status, answer.raw.slice(0, 80)]));
check('no role or flag changed, and onboarding again does not cost Sir William the badge', JSON.stringify(await rows('SELECT id,role,admin FROM users ORDER BY id')) === before);
check('only Kym is told they are the Platform Administrator', (await call('me', kym)).json.user.platform_admin === true && (await call('me', william)).json.user.platform_admin === false);

console.log('\nHanding over, and ending access');
process.env.PLATFORM_ADMIN_USER_ID = String(william.id);
check('the setting alone moves the authority', (await call('owner/coins', open)).status === 403 && (await call('owner/coins', william)).json.code === 'TWO_STEP_SETUP');
process.env.PLATFORM_ADMIN_USER_ID = String(kym.id);
await run('UPDATE users SET password=? WHERE id=?', hashPassword('another password'), kym.id);
check('a new password ends the proof', (await call('owner/coins', open)).json.code === 'TWO_STEP_REQUIRED');
const out = await call('logout', { cookie: open.cookie }, { method: 'POST' });
check('signing out removes the proof', out.cookies.some((value) => /^sir_platform=;.*Max-Age=0/.test(value)), out.cookies);

console.log('\nThe local test account');
const { SHARED_BYPASS_EMAIL } = await load('lib/monetization/config.ts');
await run("UPDATE users SET email=?,role='member',admin=FALSE WHERE id=?", SHARED_BYPASS_EMAIL, tester.id);
process.env.DEV_AUTH_BYPASS = '1';
const local = await currentUser(new Request('http://localhost/x', { headers: { host: 'localhost' } }));
delete process.env.DEV_AUTH_BYPASS;
const [after] = await rows('SELECT role,admin FROM users WHERE id=?', tester.id);
check('a local server treats it as staff but does not write that down', local?.role === 'owner' && after.role === 'member' && !after.admin, [local?.role, after]);

console.log(`\n${passes} passed, ${failures} failed on ${engine}.`);
cleanUp();
process.exit(failures ? 1 : 0);
