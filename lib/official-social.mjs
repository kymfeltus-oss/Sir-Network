import crypto from 'node:crypto';

/**
 * SIR Network's official and automated community accounts: their profiles, starter content, and the templates the
 * automated social cycle posts from.
 *
 * Plain JavaScript on purpose: `scripts/migrate-postgres.mjs` (Node, no TypeScript) and `lib/db.ts` (the app) run the
 * same seeding code. Types live in official-social.d.mts.
 *
 * - The accounts are ordinary `users` rows; automation metadata is internal and never shown to members.
 * - Their email addresses use a reserved `.invalid` domain, so mail can never be delivered to them.
 * - Their password is the scrypt hash (lib/auth.ts format) of a random secret that is thrown away straight after
 *   hashing, so nobody can sign in to them. `scripts/official-social-accounts.mjs set-password` changes that for one
 *   account, at run time, when the team needs it.
 * - Content is prompts, welcomes and commentary. It makes no claims about real churches, pastors or news events.
 */

export const OFFICIAL_EMAIL_DOMAIN = 'official.sir-network.invalid';
/** network_settings key recorded once the accounts and starter content exist. While it is present, seeding does nothing. */
export const OFFICIAL_SEED_MARKER = 'official_social_seed_v1';
const POLL_GRAPHICS_MARKER = 'official_poll_graphics_v1';
const EXPERIENCE_POLL_MARKER = 'app_experience_poll_v1';

/** Kept for compatibility with the shared account serializer; automated profiles never expose a label. */
export function officialBadgeText(label, automated) {
  return automated ? '' : String(label || '').trim();
}

/** Same format and parameters as hashPassword() in lib/auth.ts: `salt:hex`, scrypt N=16384 r=8 p=1, 64-byte key. */
export function passwordHash(secret) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(secret), Buffer.from(salt, 'hex'), 64, { N: 16_384, r: 8, p: 1 });
  return `${salt}:${derived.toString('hex')}`;
}

/** A valid hash of a random secret that is never stored, logged or returned, so the account cannot be signed in to. */
export function lockedPasswordHash() {
  return passwordHash(crypto.randomBytes(32).toString('base64url'));
}

function seconds() {
  return Math.floor(Date.now() / 1000);
}

// SIR palette: district #101011, ink #151515, paper #f7f6f2, rose #ff4168, citron #d8fa82, gold #d5b57c.
export const OFFICIAL_SOCIAL_ACCOUNTS = [
  { handle: 'sir.insider', name: 'SIR Insider', bio: 'Updates and community questions from SIR Network.', colors: ['#151515', '#ff4168', '#d8fa82'] },
  { handle: 'marcus.vance', name: 'Marcus Vance', bio: 'Culture conversations and community questions.', colors: ['#ff4168', '#3a1d28', '#f7f6f2'] },
  { handle: 'tasha.cole', name: 'Tasha Cole', bio: 'Choir and gospel music conversations.', colors: ['#d8fa82', '#4b5a22', '#151515'] },
  { handle: 'rev.davis', name: 'Rev. Davis', bio: 'Weekly reflections and church conversation.', colors: ['#d5b57c', '#3d2f19', '#151515'] },
  { handle: 'naya.brooks', name: 'Naya Brooks', bio: 'Youth, faith and culture prompts.', colors: ['#ff4168', '#d5b57c', '#151515'] },
  { handle: 'jordan.miles', name: 'Jordan Miles', bio: 'Rehearsal prompts and gospel chord talk.', colors: ['#29292b', '#ff4168', '#f7f6f2'] },
  { handle: 'devon.k', name: 'Devon K.', bio: 'Friendly debate prompts, hot takes cooled with grace.', colors: ['#1b1b1d', '#d8fa82', '#d8fa82'] },
  { handle: 'churchgirl.chronicles', name: 'Church Girl Chronicles', bio: 'Fellowship hall questions, Sunday style and kind conversation.', colors: ['#f7f6f2', '#ff4168', '#151515'] },
  { handle: 'grace.notes', name: 'Grace Notes', bio: 'Hymns, harmonies and the songs we grew up on.', colors: ['#d5b57c', '#f7f6f2', '#151515'] },
  { handle: 'elijah.reed', name: 'Elijah Reed', bio: 'Usher board and volunteer appreciation prompts.', colors: ['#3a1d28', '#d5b57c', '#f7f6f2'] }
];

const PROFILE_BY_HANDLE = new Map(OFFICIAL_SOCIAL_ACCOUNTS.map(profile => [profile.handle, profile]));
const FALLBACK_COLORS = ['#151515', '#ff4168', '#d8fa82'];

export function officialEmail(handle) {
  return `${String(handle).replace(/[^a-z0-9]/g, '_')}@${OFFICIAL_EMAIL_DOMAIN}`;
}

function escapeXml(value) {
  return String(value).replace(/[<>&'"]/g, char => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '\'': '&apos;', '"': '&quot;' })[char] || char);
}

function initials(name) {
  return String(name).replace(/[^A-Za-z ]/g, ' ').split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase() || 'S';
}

/** A monogram avatar as an SVG data URI (no network request; the CSP allows img-src data:). */
export function officialAvatar(profile) {
  const [from, to, ink] = profile.colors;
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 96 96'><defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='${from}'/><stop offset='1' stop-color='${to}'/></linearGradient></defs><rect width='96' height='96' fill='url(#g)'/><text x='48' y='60' text-anchor='middle' font-family='Arial,Helvetica,sans-serif' font-size='34' font-weight='700' letter-spacing='-1' fill='${ink}'>${escapeXml(initials(profile.name))}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** Poster artwork in the SIR palette, as an SVG data URI stored on the record (works with every social_media layout). */
export function officialArtDataUri(handle, art, shape, seed) {
  const colors = PROFILE_BY_HANDLE.get(handle)?.colors || FALLBACK_COLORS;
  const width = 1080;
  const height = shape === 'story' ? 1920 : 1350;
  const [from, to, ink] = colors;
  const accent = seed % 2 ? '#d8fa82' : '#ff4168';
  const cx = 260 + (seed * 173) % 560;
  const cy = Math.round(height * (0.28 + ((seed * 37) % 20) / 100));
  const words = String(art.word).split(' ');
  const size = words.some(word => word.length > 8) ? 128 : 160;
  const reserved = shape === 'story' ? 460 : 190; // Stories keep the bottom clear for the reply bar.
  const baseline = height - reserved - (words.length - 1) * size * 0.9;
  const lines = words.map((word, index) => `<text x='76' y='${Math.round(baseline + index * size * 0.9)}' font-family='Arial,Helvetica,sans-serif' font-size='${size}' font-weight='900' letter-spacing='-7' fill='#f7f6f2'>${escapeXml(word)}</text>`).join('');
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${width} ${height}' width='${width}' height='${height}'>`
    + `<defs><linearGradient id='bg' x1='0' y1='0' x2='0.4' y2='1'><stop offset='0' stop-color='${from}'/><stop offset='0.55' stop-color='${to}'/><stop offset='1' stop-color='#101011'/></linearGradient></defs>`
    + `<rect width='${width}' height='${height}' fill='url(#bg)'/>`
    + `<circle cx='${cx}' cy='${cy}' r='${shape === 'story' ? 330 : 270}' fill='${accent}' opacity='0.82'/>`
    + `<circle cx='${width - cx / 2}' cy='${cy + 220}' r='190' fill='none' stroke='#f7f6f2' stroke-width='7' opacity='0.45'/>`
    + `<path d='M0 ${Math.round(height * 0.7)} L${width} ${Math.round(height * 0.56)} L${width} ${height} L0 ${height} Z' fill='#101011' opacity='0.72'/>`
    + lines
    + `<text x='82' y='${baseline + (words.length - 1) * size * 0.9 + 80}' font-family='Arial,Helvetica,sans-serif' font-size='34' font-weight='700' letter-spacing='8' fill='${accent === '#ff4168' ? '#d8fa82' : '#ff4168'}'>${escapeXml(art.caption)}</text>`
    + (shape === 'story' ? '' : `<text x='${width - 76}' y='110' text-anchor='end' font-family='Arial,Helvetica,sans-serif' font-size='30' font-weight='700' letter-spacing='6' fill='${ink}' opacity='0.8'>@${escapeXml(String(handle).toUpperCase())}</text>`)
    + '</svg>';
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** One social record, written the same way createSocialRecord() in lib/social.ts writes one. */
export async function insertOfficialRecord(db, ownerId, input) {
  const media = input.media ? [input.media] : [];
  const extra = { format: input.format, media: input.media || '', media_ids: media, source: '', options: input.options || [], ...(input.template ? { template: input.template } : {}) };
  const visibility = input.circleId ? 'circle' : 'public';
  const id = await db.insert('INSERT INTO records(kind,owner,title,body,extra,visibility,state,created,updated) VALUES(?,?,?,?,?,?,?,?,?)', ['post', ownerId, input.title || '', input.body || '', JSON.stringify(extra), visibility, 'published', input.created, input.created]);
  await db.run('INSERT INTO social_details(record_id,format,media,source,options,expires,circle_id) VALUES(?,?,?,?,?,?,?)', [id, input.format, input.media || '', '', JSON.stringify(input.options || []), input.format === 'story' ? input.created + 86400 : 0, input.circleId || null]);
  return id;
}

async function addBrandedPollGraphics(db) {
  const claimed = await db.run('INSERT INTO network_settings(key,value) VALUES(?,?) ON CONFLICT DO NOTHING', [POLL_GRAPHICS_MARKER, String(seconds())]);
  if (!claimed.changes) return;
  const rows = await db.all('SELECT r.id,r.extra,u.handle FROM records r JOIN social_details d ON d.record_id=r.id JOIN users u ON u.id=r.owner WHERE d.format=? AND u.is_automated=?', ['poll', db.bool(true)]);
  for (const row of rows) {
    let extra;
    try { extra = JSON.parse(String(row.extra || '{}')); } catch { extra = {}; }
    if (extra.media) continue;
    const media = officialArtDataUri(String(row.handle), { word: 'PULSE CHECK', caption: 'HAVE YOUR SAY' }, 'post', Number(row.id));
    extra.media = media;
    extra.media_ids = [media];
    await db.run('UPDATE records SET extra=?,updated=? WHERE id=?', [JSON.stringify(extra), seconds(), Number(row.id)]);
    await db.run('UPDATE social_details SET media=? WHERE record_id=?', [media, Number(row.id)]);
  }
}

async function addExperiencePoll(db) {
  const claimed = await db.run('INSERT INTO network_settings(key,value) VALUES(?,?) ON CONFLICT DO NOTHING', [EXPERIENCE_POLL_MARKER, String(seconds())]);
  if (!claimed.changes) return;
  const owner = await db.get('SELECT id FROM users WHERE LOWER(handle)=LOWER(?) AND is_automated=?', ['sir.insider', db.bool(true)]);
  if (!owner) return;
  const media = officialArtDataUri('sir.insider', { word: 'NETWORK PULSE', caption: 'YOUR EXPERIENCE' }, 'post', 91);
  await insertOfficialRecord(db, Number(owner.id), {
    title: 'How is SIR. NETWORK working for you?',
    body: 'Choose one, then tell us what would make the network better in the comments.',
    format: 'poll',
    media,
    options: ['I am finding my people', 'I am here for the live room', 'I am still exploring'],
    created: seconds(),
    template: 'app-experience-poll'
  });
}

// Starter content. Welcomes, prompts and culture commentary only: no membership testimonials, and no claims about
// real churches, pastors or news events.
const STARTER_POSTS = [
  { handle: 'sir.insider', hoursAgo: 0.6, body: 'Welcome to SIR Network! Glad to have you in the building.' },
  { handle: 'marcus.vance', hoursAgo: 1.4, body: 'Excited to be part of the SIR Network community. Drop your city below.' },
  { handle: 'sir.insider', hoursAgo: 2.6, body: 'Tap into Sir Society updates and today\'s top culture conversations.' },
  { handle: 'jordan.miles', hoursAgo: 3.5, format: 'photo', art: { word: 'REHEARSAL', caption: 'THURSDAY / 9 PM' }, body: 'Rehearsal night prompt: which song does your choir always need one more run at?' },
  { handle: 'rev.davis', hoursAgo: 6, title: 'A Monday reflection', body: 'The message is not over when the benediction ends. What are you carrying into this week?' },
  { handle: 'naya.brooks', hoursAgo: 9, format: 'poll', title: 'Best part of Sunday?', art: { word: 'PULSE CHECK', caption: 'HAVE YOUR SAY' }, options: ['The choir', 'The sermon', 'Fellowship hall', 'Brunch after'] },
  { handle: 'grace.notes', hoursAgo: 13, format: 'photo', art: { word: 'HYMNAL', caption: 'OLD SONGS / NEW VOICES' }, body: 'Old hymnals, new harmonies. Which hymn should every young choir learn first?' },
  { handle: 'devon.k', hoursAgo: 18, body: 'Debate prompt: the early service crowd is the most dedicated group in any congregation. Agree or disagree?' },
  { handle: 'elijah.reed', hoursAgo: 24, body: 'Usher board check-in: hats that block the view, church fans in July, the baby who steals the whole service. What is your favourite back-row moment?' },
  { handle: 'tasha.cole', hoursAgo: 31, format: 'photo', art: { word: 'SUNDAY BEST', caption: 'ROBES PRESSED' }, body: 'Sunday best check: robes pressed, shoes shined. Show us how your section gets ready.' },
  { handle: 'churchgirl.chronicles', hoursAgo: 38, body: 'Fellowship hall debate: peach cobbler or banana pudding? Defend your answer.' },
  { handle: 'marcus.vance', hoursAgo: 46, format: 'photo', art: { word: 'SOUND CHECK', caption: 'DOORS AT 7' }, body: 'Musicians and sound teams: what is the first thing you check before service starts?' }
];

const STARTER_STORIES = [
  { handle: 'sir.insider', hoursAgo: 1, art: { word: 'WELCOME IN', caption: 'SIR. NETWORK' } },
  { handle: 'tasha.cole', hoursAgo: 3, art: { word: 'CHOIR ROOM', caption: 'WARM-UPS' } },
  { handle: 'naya.brooks', hoursAgo: 4, art: { word: 'YOUTH NIGHT', caption: 'FRIDAY PROMPT' }, body: 'What is one song your youth group cannot stop singing?' },
  { handle: 'rev.davis', hoursAgo: 6, art: { word: 'BE STILL', caption: 'A QUIET MORNING' } },
  { handle: 'churchgirl.chronicles', hoursAgo: 8, art: { word: 'HAT CHECK', caption: 'SUNDAY STYLE' } },
  { handle: 'marcus.vance', hoursAgo: 0.4, art: { word: 'ROLL CALL', caption: 'DROP YOUR CITY' } }
];

// [starter post index, commenter handle, body]: hosts opening the conversation on the welcome posts.
const STARTER_COMMENTS = [
  [0, 'tasha.cole', 'Glad you are here. Introduce yourself below.'],
  [0, 'naya.brooks', 'Say hi and tell us what you are listening to this week.'],
  [1, 'grace.notes', 'Starting the roll call: reply with your city and your home choir\'s best song.'],
  [6, 'jordan.miles', 'Musicians, add the key you would teach it in.']
];

const STARTER_CIRCLES = [
  { owner: 'tasha.cole', name: 'Choir Room', description: 'Rehearsal notes, warm-ups and set lists.', members: ['jordan.miles', 'grace.notes'], prompt: 'Choir Room prompt: share the warm-up your section swears by.' },
  { owner: 'churchgirl.chronicles', name: 'Fellowship Hall', description: 'Kind words, good food and church conversation.', members: ['naya.brooks', 'elijah.reed'], prompt: 'Fellowship Hall prompt: what dish should every church potluck have?' }
];

// Templates for runAutomatedSocialCycle() in lib/social.ts. A template is skipped if any automated account used it in
// the last 48 hours. Prompts and commentary only ("church conversation"), never news or claims about real people.
export const CYCLE_POST_TEMPLATES = [
  { key: 'gospel-repeat', topic: 'gospel music', body: 'Gospel music check-in: which song has been on repeat for you this week?' },
  { key: 'gospel-rehearsal', topic: 'gospel music', body: 'Choir directors and section leaders: what is one rehearsal habit that changed your sound?' },
  { key: 'gospel-poll', topic: 'gospel music', format: 'poll', title: 'Sunday morning soundtrack?', art: { word: 'SOUNDTRACK', caption: 'VOTE BELOW' }, options: ['Classic hymns', 'Contemporary gospel', 'Quartet', 'Praise and worship'] },
  { key: 'gospel-art', topic: 'gospel music', format: 'photo', art: { word: 'CHOIR NIGHT', caption: 'WARM-UPS AT 7' }, body: 'Choir night prompt: what is your section\'s go-to warm-up?' },
  { key: 'church-tradition', topic: 'church life', body: 'Church conversation: what is one tradition from your home church you hope never goes away?' },
  { key: 'church-potluck', topic: 'church life', body: 'Fellowship hall question: who makes the best dish at your church potluck, and what is it?' },
  { key: 'church-volunteers', topic: 'church life', body: 'Volunteer appreciation: tell us about an usher, greeter or volunteer who makes Sunday work.' },
  { key: 'church-art', topic: 'church life', format: 'photo', art: { word: 'FELLOWSHIP', caption: 'AFTER SERVICE' }, body: 'After-service conversation: where does your church family gather once the benediction is done?' },
  { key: 'culture-faith', topic: 'culture commentary', body: 'Culture commentary: faith shows up in music, fashion and film. Where have you noticed it lately?' },
  { key: 'culture-style', topic: 'culture commentary', body: 'Sunday best, weekday style: does what you wear to service change how you show up?' },
  { key: 'culture-hospitality', topic: 'culture commentary', body: 'Let\'s talk hospitality. What makes a first-time visitor feel at home?' },
  { key: 'community-win', topic: 'community check-in', body: 'Community check-in: how is your week going? Share one win, big or small.' },
  { key: 'community-intro', topic: 'community check-in', body: 'New here? Introduce yourself with your city and the song that got you through this year.' },
  { key: 'community-praise', topic: 'community check-in', body: 'Midweek check-in: share a praise report or something you are grateful for today.' }
];

export const CYCLE_STORY_TEMPLATES = [
  { key: 'story-morning', topic: 'community check-in', art: { word: 'GOOD MORNING', caption: 'CHECK IN BELOW' } },
  { key: 'story-midweek', topic: 'community check-in', art: { word: 'MIDWEEK', caption: 'HOW ARE YOU?' }, body: 'Reply with one word for your week.' },
  { key: 'story-choir', topic: 'gospel music', art: { word: 'CHOIR ROOM', caption: 'TONIGHT' } },
  { key: 'story-stillness', topic: 'church life', art: { word: 'BE STILL', caption: 'A QUIET MOMENT' } },
  { key: 'story-fellowship', topic: 'church life', art: { word: 'FELLOWSHIP', caption: 'SAVE ME A PLATE' } },
  { key: 'story-sunday', topic: 'culture commentary', art: { word: 'SUNDAY READY', caption: 'SHOW YOUR FIT' } },
  { key: 'story-gospel', topic: 'gospel music', art: { word: 'GOSPEL PICK', caption: 'WHAT IS ON REPEAT?' } },
  { key: 'story-rollcall', topic: 'community check-in', art: { word: 'ROLL CALL', caption: 'DROP YOUR CITY' } }
];

export const CYCLE_COMMENT_TEMPLATES = [
  'Thank you for sharing this with the network.',
  'Appreciate you bringing this to the conversation.',
  'This is the kind of conversation SIR Network is here for.',
  'Love seeing this. Keep sharing with the community.',
  'Good word. Who else has thoughts on this?',
  'Thanks for posting. Glad you are part of the conversation.'
];

async function provisionAccounts(db, created) {
  const ids = new Map();
  for (const profile of OFFICIAL_SOCIAL_ACCOUNTS) {
    // ON CONFLICT DO NOTHING (any unique key: handle or email) on both SQLite and PostgreSQL.
    await db.run('INSERT INTO users(email,handle,name,password,created,bio,avatar_url,onboarding_completed,is_automated,badge_label) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING', [officialEmail(profile.handle), profile.handle, profile.name, lockedPasswordHash(), created, profile.bio, officialAvatar(profile), db.bool(true), db.bool(true), '']);
    const row = await db.get('SELECT id,email FROM users WHERE LOWER(handle)=LOWER(?)', [profile.handle]);
    // A member who already owns the handle keeps it: that account is skipped, never relabelled or posted from.
    if (row && String(row.email) === officialEmail(profile.handle)) ids.set(profile.handle, Number(row.id));
  }
  return ids;
}

/**
 * Create the accounts and their starter posts, Stories, comments and circles exactly once.
 * `db` is a small adapter (get/all/run/insert/bool with `?` placeholders), supplied by lib/db.ts or by
 * scripts/migrate-postgres.mjs. Run it inside a transaction: the marker row is written first, so a concurrent or
 * repeated run finds it and changes nothing, and a failed run rolls the marker back with everything else.
 */
export async function seedOfficialSocialAccounts(db) {
  const summary = { seeded: false, accounts: 0, posts: 0, stories: 0, comments: 0, circles: 0 };
  const created = seconds();
  const claimed = await db.run('INSERT INTO network_settings(key,value) VALUES(?,?) ON CONFLICT DO NOTHING', [OFFICIAL_SEED_MARKER, String(created)]);
  if (!claimed.changes) {
    await addBrandedPollGraphics(db);
    await addExperiencePoll(db);
    return summary;
  }
  summary.seeded = true;
  const accounts = await provisionAccounts(db, created - 30 * 86400);
  summary.accounts = accounts.size;

  // The accounts follow one another so profiles are not empty. Nothing follows a member.
  const ids = [...accounts.values()];
  for (const [index, follower] of ids.entries()) {
    for (const following of [ids[(index + 1) % ids.length], ids[(index + 3) % ids.length]]) {
      if (following && following !== follower) await db.run('INSERT INTO follows(follower_id,following_id) VALUES(?,?) ON CONFLICT DO NOTHING', [follower, following]);
    }
  }

  // Feeds list newest id first, so insert oldest first to keep id order and time order the same.
  const postIds = new Map();
  for (const [index, post] of [...STARTER_POSTS.entries()].sort((left, right) => right[1].hoursAgo - left[1].hoursAgo)) {
    const ownerId = accounts.get(post.handle);
    if (!ownerId) continue;
    const at = Math.round(created - post.hoursAgo * 3600);
    const media = post.art ? officialArtDataUri(post.handle, post.art, 'post', index + 1) : '';
    postIds.set(index, await insertOfficialRecord(db, ownerId, { title: post.title, body: post.body, format: post.format || 'text', media, options: post.options, created: at }));
    summary.posts += 1;
  }
  for (const [postIndex, handle, body] of STARTER_COMMENTS) {
    const recordId = postIds.get(postIndex);
    const ownerId = accounts.get(handle);
    if (!recordId || !ownerId) continue;
    await db.insert('INSERT INTO comments(record_id,owner,body,created) VALUES(?,?,?,?)', [recordId, ownerId, body, Math.round(created - STARTER_POSTS[postIndex].hoursAgo * 3600) + 600]);
    summary.comments += 1;
  }
  for (const [index, story] of [...STARTER_STORIES.entries()].sort((left, right) => right[1].hoursAgo - left[1].hoursAgo)) {
    const ownerId = accounts.get(story.handle);
    if (!ownerId) continue;
    const at = Math.round(created - story.hoursAgo * 3600);
    await insertOfficialRecord(db, ownerId, { body: story.body, format: 'story', media: officialArtDataUri(story.handle, story.art, 'story', index + 2), created: at });
    summary.stories += 1;
  }
  for (const circle of STARTER_CIRCLES) {
    const ownerId = accounts.get(circle.owner);
    if (!ownerId) continue;
    const circleId = await db.insert('INSERT INTO social_circles(owner,name,description,visibility,created) VALUES(?,?,?,?,?)', [ownerId, circle.name, circle.description, 'public', created - 86400]);
    await db.run('INSERT INTO social_circle_members(circle_id,user_id,role,created) VALUES(?,?,?,?) ON CONFLICT DO NOTHING', [circleId, ownerId, 'owner', created - 86400]);
    for (const member of circle.members) {
      const memberId = accounts.get(member);
      if (memberId) await db.run('INSERT INTO social_circle_members(circle_id,user_id,role,created) VALUES(?,?,?,?) ON CONFLICT DO NOTHING', [circleId, memberId, 'member', created - 86000]);
    }
    await insertOfficialRecord(db, ownerId, { body: circle.prompt, format: 'text', circleId, created: created - 80000 });
    summary.circles += 1;
  }
  await addBrandedPollGraphics(db);
  await addExperiencePoll(db);
  return summary;
}
