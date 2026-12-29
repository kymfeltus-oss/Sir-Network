/* The filter for objectionable words, and that nothing refused is saved. SIR_TEST_POSTGRES works as in test-prelaunch-defects.mjs.
   node --experimental-transform-types --disable-warning=ExperimentalWarning scripts/test-content-filter.mjs */
import { cleanUp, engine, load, request, rows, run, token } from './lib/direct.mjs';

const { isObjectionable } = await load('lib/content-filter.ts');
let failures = 0;
const check = (name, ok, got = '') => { if (!ok) failures += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${JSON.stringify(got)}`}`); };
const BAD = 'you are a f4ggot';

const refused = ['go kill yourself', 'KYS', 'k.y.s kys', 'im going to kill you', 'I will rape her', 'you f a g g o t', 'F@GG0T', 'fággot', 'fag\u200bgot', 'faggggot', 'gas the jews', 'child porn', 'nudes of minors', 'sex with a minor', 'cp links here', 'ni99er', 'ill kill you', 'you need to kill yourself', 'just go kill urself'];
const allowed = ['This show is fucking great', 'Niger and Nigeria both played', "don't kill yourself, please call someone", 'please do not hang yourself over it', "I'll shoot you a message", 'Killing it tonight!', 'You killed that verse', 'Scunthorpe United', 'raccoon and tycoon', 'kids concert this Sunday', 'my children love this', 'Black gay artists we love', 'the Jews of Harlem, a history', 'a minor chord', 'Great set 👏🏾👏🏾', 'Dick Gregory', 'CP time', 'He raped the mic', '¿Qué tal? Mañana', '', "If someone tells you to kill yourself, report them", "They told me to kill myself in high school", "please don't ever kill yourself, we love you", "You don't have to kill yourself working two jobs", "I'm gonna kill you with kindness", "He said I will kill you and I called the police", "Kiké Hernández hit a homer", "I was called a slur at work today", "Lynching is part of our history", "Black people were enslaved", "Gay rights are human rights", "rape survivors deserve support", "sex education for kids", "As a trans woman I am proud", "Whites only signs were common in the 1950s", "Child pornography laws need to be stronger", "my niggas pulled up", "Racism is still real"];
for (const words of refused) check(`refused: ${words.slice(0, 3)}…`, isObjectionable(words), words);
for (const words of allowed) check(`allowed: ${words}`, !isObjectionable(words), words);

await (await load('lib/db.ts')).ensureDatabaseSchema();
await (await load('lib/society.ts')).ensureSocietySchema();
const { hashSession } = await load('lib/auth.ts');
const people = {};
for (const name of ['writer', 'reader']) {
  const secret = token(), handle = `${name}${Date.now() % 1e6}`;
  const [{ id }] = await rows("INSERT INTO users(email,handle,name,password,created) VALUES(?,?,?,'x',1) RETURNING id", `${handle}@example.test`, handle, name);
  await run('INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)', hashSession(secret), id, 9999999999);
  people[name] = { id: Number(id), handle, cookie: `sir_session=${secret}` };
}
const { writer, reader } = people;
const [user] = await rows('SELECT * FROM users WHERE id=?', writer.id);
const social = await load('lib/social.ts');
const outcome = async (work) => { try { const answer = await work(); return answer?.status ?? 200; } catch (error) { return error.status ?? error.message; } };
try {
  const [{ id: post }] = await rows("INSERT INTO records(kind,owner,title,body,extra,visibility,state,created,updated) VALUES('post',?,'t','b','{}','public','published',1,1) RETURNING id", reader.id);
  await run("INSERT INTO message_preferences(user_id,mode) VALUES(?,'all')", reader.id);
  const comment = (body) => outcome(async () => (await load('app/api/records/[rid]/comments/route.ts')).POST(request('/x', { method: 'POST', cookie: writer.cookie, body: { body } }), { params: Promise.resolve({ rid: String(post) }) }));
  check('comment: refused', await comment(BAD) === 422);
  const fine = await comment('lovely'); check('comment: an ordinary one is saved', fine === 200 || fine === 201, fine);
  check('post: refused', await outcome(() => social.createSocialRecord(user, { body: BAD, format: 'text' })) === 422);
  check('poll option: refused', await outcome(() => social.createSocialRecord(user, { body: 'pick', format: 'poll', options: ['ok', BAD] })) === 422);
  check('direct message: refused', await outcome(() => social.sendMessage(user, reader.id, BAD)) === 422);
  check('direct message: an ordinary one is sent', await outcome(() => social.sendMessage(user, reader.id, 'hello')) === 200);
  const profile = await load('app/api/profile/route.ts');
  const saveProfile = profile.PUT ?? profile.PATCH ?? profile.POST;
  check('profile: refused', await outcome(() => saveProfile(request('/x', { method: profile.PUT ? 'PUT' : profile.PATCH ? 'PATCH' : 'POST', cookie: writer.cookie, body: { name: 'Writer', bio: BAD, interests: '', alerts: false } }))) === 422);
  const later = async (file, method, body, params = {}) => outcome(async () => (await load(file))[method](request('/x', { method, cookie: writer.cookie, body }), { params: Promise.resolve(params) }));
  check('profile setup: refused', await later('app/api/auth/onboarding/route.ts', 'PATCH', { step: 'bio', bio: BAD }) === 422);
  check('profile setup interests: refused', await later('app/api/auth/onboarding/route.ts', 'PATCH', { step: 'interests', interests: ['music', 'food', BAD] }) === 422);
  check('older setup page interests: refused', await later('app/api/users/me/onboarding/route.ts', 'PATCH', { display_name: 'W', bio: '', website_url: '', interests: [BAD], complete: false }) === 422);
  check('Account Center name: refused', await later('app/api/account-center/profile/route.ts', 'PATCH', { full_name: BAD, name: BAD, bio: BAD }) === 422);
  check('post by the other address: refused', await later('app/api/records/route.ts', 'POST', { kind: 'post', title: 'Hi', body: BAD }) === 422);
  check('and in what it carries, such as poll options', await later('app/api/records/route.ts', 'POST', { kind: 'post', title: 'Hi', body: 'x', extra: { options: ['ok', BAD] } }) === 422);
  check('story: refused', await outcome(() => social.createSocialRecord(user, { body: BAD, format: 'story' })) === 422);
  check('circle: refused', await later('app/api/social/[...path]/route.ts', 'POST', { name: BAD, description: '' }, { path: ['circles'] }) === 422);
  const society = await load('lib/society.ts');
  for (const [name, work] of [['comment', () => society.addSocietyComment(user, 1, BAD)], ['post', () => society.createSocietyPost(user, 1, { type: 'text', title: 'Hi', body: BAD })], ['message to everyone', () => society.massMessageSociety(user, 1, 'all', BAD)]]) check(`Society ${name}: refused`, await outcome(work) === 422, await outcome(work));
  await run("INSERT INTO live_sessions(id,host_user_id,title,status,started_at,created_at,updated_at) VALUES(?,?,'Live','live',?,?,?)", `chat-${writer.id}`, reader.id, Date.now(), Date.now(), Date.now());
  const { writeLiveChat } = await load('lib/live/chat.ts');
  const chat = async (body) => (await writeLiveChat(request('/x', { method: 'POST', cookie: writer.cookie, body: { body } }), { body })).status;
  check('live chat: refused', await chat(BAD) === 422);
  const said = await chat('great show tonight'); check('live chat: an ordinary message is sent', said === 200 || said === 201, said);
  check('username: not offered', await (await load('lib/signup.ts')).usernameAvailable('faggot_1') === false);
  const report = await load('lib/http.ts');
  check('a report may quote the words', report.text(BAD, 'reason', 500) === BAD);
  check('a password is never filtered', report.text(BAD, 'password', 500) === BAD);
  const kept = JSON.stringify([await rows('SELECT body FROM comments'), await rows('SELECT title,body FROM records'), await rows('SELECT body FROM direct_messages'), await rows('SELECT bio,name,interests FROM users'), await rows('SELECT body FROM sir_live_chat_messages')]);
  check('nothing refused was saved', !kept.includes('f4ggot'));
} finally { cleanUp(); }
console.log(failures ? `\n${failures} FAILED on ${engine}` : `\nALL PASS on ${engine}`);
process.exit(failures ? 1 : 0);
