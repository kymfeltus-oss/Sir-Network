/* Nothing about a member goes to an AI service, and the co-host still works. No request leaves this computer: every
   call is caught and its words are read. Run it with `npm run test:ai-privacy`. SIR_TEST_POSTGRES works as in the others. */
import { cleanUp, engine, load, request, rows, run, token } from './lib/direct.mjs';

process.env.ANTHROPIC_API_KEY = 'test'; process.env.ELEVENLABS_API_KEY = 'test';
// Only makes storage look connected. A line that is refused never gets as far as saving a file.
process.env.BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_test_test';
const sent = [];
let reply = { flag: 'none', note: '', line: 'Good evening and welcome in!', warm: 'Warm one', sharp: 'Sharp one', culture: 'Culture one' };
globalThis.fetch = async (input, init) => {
  const url = String(input?.url ?? input), body = String(init?.body ?? '');
  sent.push({ host: new URL(url).hostname, body });
  if (!url.includes('anthropic.com')) return new Response('{}', { status: 500 });
  return Response.json({ id: 'm', type: 'message', role: 'assistant', model: 'x', stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(reply) }], usage: { input_tokens: 1, output_tokens: 1 } });
};
let failures = 0, total = 0;
const check = (name, ok, got = '') => { total += 1; if (!ok) failures += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${String(JSON.stringify(got)).slice(0, 600)}`}`); };

const { ensureDatabaseSchema, dbBool } = await load('lib/db.ts');
await ensureDatabaseSchema();
await (await load('lib/society.ts')).ensureSocietySchema();
const { hashSession } = await load('lib/auth.ts');
const mark = String(Date.now() % 1e6), at = Date.now();
const person = async (handle, name, role = 'member') => {
  const secret = token();
  const [{ id }] = await rows("INSERT INTO users(email,handle,name,password,created,role,admin) VALUES(?,?,?,'x',1,?,?) RETURNING id", `${handle}@example.test`, handle, name, role, dbBool(role === 'owner'));
  await run("INSERT INTO identity_users(legacy_user_id,email,username,full_name,date_of_birth,account_status) VALUES(?,?,?,?,'1990-01-01','active')", id, `${handle}@example.test`, handle, name);
  await run('INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)', hashSession(secret), id, 9999999999);
  return { id: Number(id), handle, cookie: `sir_session=${secret}` };
};
try {
  const host = await person(`william${mark}`, 'Sir William', 'owner');
  const fan = await person(`zuri_fan${mark}`, 'Zuri Okafor');
  await person(`gm${mark}`, 'Grace'); await person(`quietone${mark}`, 'Tobias Lindqvist'); await person(`music${mark}`, 'Music'); await person(`goodvibes${mark}`, 'Good Vibes');
  const session = `ai-${mark}`;
  await run("INSERT INTO live_sessions(id,host_user_id,title,status,media_architecture,started_at,revision,created_at,updated_at,goal_title,goal_target_cents,goal_current_cents,top_gifter_name,top_gifter_cents,latest_gifter_name,latest_gift_cents) VALUES(?,?,'Test','live','direct_p2p',?,0,?,?,'New studio lights',10000,6150,?,6150,?,6150)", session, host.id, at, at, at, fan.handle, fan.handle);
  const said = 'my cousin lost his job yesterday and I could use some hope tonight';
  const [{ id: chatId }] = await rows('INSERT INTO sir_live_chat_messages(user_id,session_id,body,created) VALUES(?,?,?,?) RETURNING id', fan.id, session, said, at);

  const cohost = await load('app/api/owner/graphics/cohost/route.ts'), reactor = await load('app/api/owner/graphics/ai-reactor/route.ts');
  const post = async (route, body) => { sent.length = 0; const r = await route.POST(request('/x', { method: 'POST', cookie: host.cookie, body })); return { status: r.status, json: await r.json(), sent: sent.map((s) => s.body).join('\n') }; };
  const secrets = [fan.handle, 'zuri', 'okafor', said, '6150', '61.5', '61%', String(chatId) + ',"author'];
  const clean = (text) => !secrets.some((secret) => text.toLowerCase().includes(secret.toLowerCase()));

  await post(cohost, { action: 'settings', notes: "Tonight: jazz, good food and a music trivia round. Sir William hosts.", persona: 'Smooth and funny', voice: 'male', speed: 1 });
  for (const idea of ['welcome', 'society', 'gifter', 'milestone']) {
    const r = await post(cohost, { action: 'generate', idea });
    check(`co-host still writes: ${idea}`, r.status === 200 && r.sent.includes('Sir William hosts'), r);
    check(`and sends nothing about a member: ${idea}`, r.sent && clean(r.sent), r.sent);
  }
  let r = await post(cohost, { action: 'generate', idea: 'question', messageId: Number(chatId) });
  check('the old request to answer chat with AI is refused, with nothing sent', r.status === 400 && !r.sent, r);
  r = await post(cohost, { action: 'answer', messageId: Number(chatId) });
  const line = r.json.lines?.find((entry) => entry.about.includes(said));
  check('the owner can still answer a chat message by hand', r.status === 200 && line?.text === '' && !r.sent, r);

  for (const [what, notes] of [['a username', `Shout out ${fan.handle} tonight`], ['a full name', 'thank tobias lindqvist for coming'], ['an ordinary word used as a name', 'Say thank you to Grace for the cake'], ['a first name of someone in the room', 'Zuri asked about jazz'], ['an @username', 'ask @somebody to join'], ['an email address', 'write to a.b@example.org'], ['a phone number', 'call 312-555-0142'], ['words from a chat message', `Someone said "${said}"`]]) {
    await post(cohost, { action: 'settings', notes });
    r = await post(cohost, { action: 'generate', idea: 'welcome' });
    check(`notes holding ${what}: refused before sending`, r.status === 422 && !r.sent && /Nothing was sent/.test(r.json.error), r);
  }
  await post(cohost, { action: 'settings', notes: 'Say grace before dinner. Good vibes and great music on Friday, January 6, 2027. Doors at 7.' });
  await post(cohost, { action: 'write', text: `Thank you ${fan.handle}` });
  r = await post(cohost, { action: 'generate', idea: 'welcome' });
  check('ordinary words that are also names are allowed', r.status === 200 && r.sent.includes('Say grace before dinner'), r);
  check('an earlier line that names a member is left out', clean(r.sent), r.sent);

  const { cohostSpeaker } = await load('lib/ai/cohost-voice.ts');
  for (const provider of ['ElevenLabs', 'OpenAI']) {
    if (provider === 'OpenAI') { delete process.env.ELEVENLABS_API_KEY; process.env.OPENAI_API_KEY = 'test'; }
    const speaker = cohostSpeaker();
    const speak = async (text, allow) => { sent.length = 0; let error = ''; try { await speaker.speak(text, 'male', 1, allow); } catch (e) { error = e.constructor.name; } return { error, sent: sent.length }; };
    const named = await speak(`Thank you ${fan.handle}!`), fine = await speak('Welcome to the show, everybody!');
    check(`${provider}: a member's name is never sent to be voiced`, speaker.provider === provider && named.error === 'MemberInfoError' && named.sent === 0, named);
    check(`${provider}: an ordinary line is sent`, fine.sent === 1, fine);
    check(`${provider}: the co-host can say its own name`, (await speak('I am Zuri, your co-host', ['Zuri'])).sent === 1);
  }

  const { changeMotion } = await load('lib/live/motion.ts');
  await changeMotion({ action: 'cohost.save', visible: true, name: 'Nova', mediaUrl: '', layout: 'corner' }, [], 'test');
  {
    r = await post(cohost, { action: 'air', id: line.id, text: `Stay strong, ${fan.handle}`, voice: 'male', speed: 1 });
    const { readCohostStudio } = await load('lib/live/cohost.ts');
    const aired = (await readCohostStudio()).lines.find((entry) => entry.id === line.id);
    check('a line that names a member goes on air as a caption, and nothing is sent', r.status === 200 && !r.sent && aired.airedAt && !aired.clip && aired.text.includes(fan.handle), { r, aired });
  }

  r = await post(reactor, { action: 'queue', messageId: Number(chatId) });
  const item = r.json.id;
  check('a chat question still joins the queue, with nothing sent', r.status === 200 && r.json.state.items.find((entry) => entry.id === item)?.fromChat === true && !r.sent, r);
  r = await post(reactor, { action: 'draft', id: item });
  check('the AI cannot be asked about it, even directly', r.status === 409 && !r.sent, r);
  r = await post(reactor, { action: 'air', id: item, answer: 'Better days are coming.', seconds: 30 });
  check('the owner can still put their own answer on screen', r.status === 200 && !r.sent, r);
  r = await post(reactor, { action: 'ask', question: 'What makes a great Sunday dinner?' });
  const own = r.json.id; r = await post(reactor, { action: 'draft', id: own });
  check('the AI still answers a question the owner typed', r.status === 200 && r.sent.includes('Sunday dinner') && r.json.state.items.find((entry) => entry.id === own)?.draft?.answers.length === 3, r);
  r = await post(reactor, { action: 'ask', question: `What should ${fan.handle} do?` });
  const naming = r.json.id; r = await post(reactor, { action: 'draft', id: naming });
  check('but not one that names a member', !r.sent && /Nothing was sent/.test(r.json.state.items.find((entry) => entry.id === naming)?.draftError), r);
} finally { cleanUp(); }
console.log(`${engine}: ${total - failures} of ${total} passed`);
process.exit(failures ? 1 : 0);
