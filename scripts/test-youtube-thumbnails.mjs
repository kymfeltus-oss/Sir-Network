// Tests for lib/live/youtube.ts: YouTube video IDs from pasted links, and the thumbnail size priority.
// Run: npm run test:youtube   (add SIR_TEST_NETWORK=1 to also check real thumbnails on img.youtube.com)
import assert from 'node:assert/strict';
import process from 'node:process';
import {
  INVALID_YOUTUBE_URL_MESSAGE,
  looksLikeYoutubeLink,
  parseYoutubeThumbnailUrl,
  resolveYoutubeThumbnail,
  youtubeThumbnailCandidates,
  youtubeThumbnailUrl,
  youtubeVideoId,
} from '../lib/live/youtube.ts';

const ID = 'dMFPfphEu7k';
let passed = 0;
function check(name, run) {
  try { run(); passed += 1; } catch (error) { console.error(`FAIL ${name}`); throw error; }
}

const validLinks = [
  `https://www.youtube.com/watch?v=${ID}`,
  `https://youtube.com/watch?v=${ID}`,
  `youtube.com/watch?v=${ID}`,
  `www.youtube.com/watch?v=${ID}`,
  `http://www.youtube.com/watch?v=${ID}`,
  `https://m.youtube.com/watch?v=${ID}`,
  `https://music.youtube.com/watch?v=${ID}&feature=share`,
  `https://www.youtube.com/watch?v=${ID}&t=42s`,
  `https://www.youtube.com/watch?v=${ID}&list=PL1234567890&index=3`,
  `https://www.youtube.com/watch?app=desktop&v=${ID}`,
  `https://www.youtube.com/watch?v=${ID}&si=AbCdEfGhIjKlMnOp`,
  `https://youtu.be/${ID}`,
  `youtu.be/${ID}`,
  `https://youtu.be/${ID}?si=AbCdEfGhIjKlMnOp`,
  `https://youtu.be/${ID}?t=90`,
  `https://www.youtube.com/live/${ID}`,
  `https://www.youtube.com/live/${ID}?si=AbCdEfGhIjKlMnOp`,
  `youtube.com/live/${ID}?feature=shared`,
  `https://www.youtube.com/shorts/${ID}`,
  `https://youtube.com/shorts/${ID}?si=AbCdEfGhIjKlMnOp&feature=share`,
  `https://www.youtube.com/embed/${ID}?autoplay=1`,
  `https://www.youtube-nocookie.com/embed/${ID}`,
  `//www.youtube.com/embed/${ID}`,
  `<iframe width="560" height="315" src="https://www.youtube.com/embed/${ID}?si=xyz" title="YouTube video player" allowfullscreen></iframe>`,
  `  https://youtu.be/${ID}  `,
  `https://youtube.com/${ID}`, // the form the catalog stores
];
for (const link of validLinks) check(`valid: ${link}`, () => assert.equal(youtubeVideoId(link), ID, link));

check('IDs with - and _ are kept exactly', () => assert.equal(youtubeVideoId('https://youtu.be/a-B_c1D2e3F?si=x'), 'a-B_c1D2e3F'));

const invalidLinks = [
  '',
  '   ',
  'not a url',
  'https://www.youtube.com/',
  'https://www.youtube.com/watch',
  'https://www.youtube.com/watch?v=',
  'https://www.youtube.com/watch?v=short',
  `https://www.youtube.com/watch?v=${ID}extra`,
  'https://youtu.be/',
  'https://youtu.be/short',
  'https://www.youtube.com/live/',
  'https://www.youtube.com/shorts/',
  'https://www.youtube.com/channel/UC1234567890abcdefghij',
  'https://www.youtube.com/@sirnetwork',
  'https://www.youtube.com/c/SirNetwork',
  'https://www.youtube.com/playlist?list=PL1234567890',
  'https://www.youtube.com/results?search_query=sir+network',
  `https://example.com/watch?v=${ID}`,
  `https://notyoutube.com/watch?v=${ID}`,
  `https://youtube.com.evil.example/watch?v=${ID}`,
  'https://vimeo.com/123456789',
  'https://stream.mux.com/abc123.m3u8',
  'https://cdn.example.com/video.mp4',
];
for (const link of invalidLinks) check(`invalid: ${JSON.stringify(link)}`, () => assert.equal(youtubeVideoId(link), null, link));

check('a bare ID is not YouTube unless allowed', () => {
  assert.equal(youtubeVideoId(ID), null);
  assert.equal(youtubeVideoId(ID, { allowBareId: true }), ID);
  assert.equal(youtubeVideoId('abc', { allowBareId: true }), null);
});
check('non-string input', () => {
  assert.equal(youtubeVideoId(undefined), null);
  assert.equal(youtubeVideoId(null), null);
  assert.equal(youtubeVideoId(42), null);
});

check('looksLikeYoutubeLink spots YouTube links with no video', () => {
  for (const link of ['https://www.youtube.com/@sirnetwork', 'youtube.com/watch?v=short', 'https://youtu.be/', 'https://m.youtube.com/playlist?list=PL1']) assert.equal(looksLikeYoutubeLink(link), true, link);
  for (const link of ['', 'https://vimeo.com/1', 'https://cdn.example.com/youtube-clip.mp4', `https://example.com/watch?v=${ID}`, 'abc123def45', '/assets/video.mp4']) assert.equal(looksLikeYoutubeLink(link), false, link);
});

check('error message names the accepted formats', () => {
  assert.match(INVALID_YOUTUBE_URL_MESSAGE, /valid video ID/);
  assert.match(INVALID_YOUTUBE_URL_MESSAGE, /youtu\.be/);
});

check('thumbnail URLs and their priority', () => {
  assert.equal(youtubeThumbnailUrl(ID), `https://img.youtube.com/vi/${ID}/maxresdefault.jpg`);
  assert.equal(youtubeThumbnailUrl(ID, 'hqdefault'), `https://img.youtube.com/vi/${ID}/hqdefault.jpg`);
  assert.deepEqual(youtubeThumbnailCandidates(ID), [
    `https://img.youtube.com/vi/${ID}/maxresdefault.jpg`,
    `https://img.youtube.com/vi/${ID}/sddefault.jpg`,
    `https://img.youtube.com/vi/${ID}/hqdefault.jpg`,
  ]);
});

check('parseYoutubeThumbnailUrl', () => {
  assert.deepEqual(parseYoutubeThumbnailUrl(`https://img.youtube.com/vi/${ID}/sddefault.jpg`), { id: ID, quality: 'sddefault' });
  assert.deepEqual(parseYoutubeThumbnailUrl(`https://i.ytimg.com/vi/${ID}/hqdefault.jpg`), { id: ID, quality: 'hqdefault' });
  assert.equal(parseYoutubeThumbnailUrl('https://cdn.example.com/thumb.jpg'), null);
  assert.equal(parseYoutubeThumbnailUrl('/api/live/catalog/media/abcdefghijklmnopqrstuvwx'), null);
  assert.equal(parseYoutubeThumbnailUrl(''), null);
});

async function resolvedWith(available) {
  const checked = [];
  const url = await resolveYoutubeThumbnail(ID, async (candidate) => { checked.push(candidate.split('/').pop()); return available.some(name => candidate.endsWith(`/${name}.jpg`)); });
  return { picked: url.split('/').pop(), checked };
}
assert.deepEqual(await resolvedWith(['maxresdefault', 'sddefault', 'hqdefault']), { picked: 'maxresdefault.jpg', checked: ['maxresdefault.jpg'] });
assert.deepEqual(await resolvedWith(['sddefault', 'hqdefault']), { picked: 'sddefault.jpg', checked: ['maxresdefault.jpg', 'sddefault.jpg'] });
assert.deepEqual(await resolvedWith(['hqdefault']), { picked: 'hqdefault.jpg', checked: ['maxresdefault.jpg', 'sddefault.jpg'] });
assert.deepEqual(await resolvedWith([]), { picked: 'hqdefault.jpg', checked: ['maxresdefault.jpg', 'sddefault.jpg'] });
passed += 4;

if (process.env.SIR_TEST_NETWORK === '1') {
  // Real videos: dMFPfphEu7k has a max-resolution thumbnail; jNQXAC9IVRw (2005) has neither maxres nor sd.
  const exists = async (url) => (await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(5000) })).ok;
  assert.equal(await resolveYoutubeThumbnail('dMFPfphEu7k', exists), 'https://img.youtube.com/vi/dMFPfphEu7k/maxresdefault.jpg');
  assert.equal(await resolveYoutubeThumbnail('jNQXAC9IVRw', exists), 'https://img.youtube.com/vi/jNQXAC9IVRw/hqdefault.jpg');
  passed += 2;
  console.log('Network checks against img.youtube.com passed.');
}

console.log(`YouTube thumbnail tests passed: ${passed}`);
