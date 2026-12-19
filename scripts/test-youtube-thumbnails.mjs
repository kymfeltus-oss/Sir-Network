// Tests for lib/live/youtube.ts: YouTube video IDs from pasted links, and the thumbnail size priority.
// Run: npm run test:youtube   (add SIR_TEST_NETWORK=1 to also check real thumbnails on i.ytimg.com)
import assert from 'node:assert/strict';
import process from 'node:process';
import {
  INVALID_YOUTUBE_URL_MESSAGE,
  looksLikeYoutubeLink,
  parseYoutubeThumbnailUrl,
  resolveYoutubeThumbnail,
  youtubeIdFromPlaybackUrl,
  youtubePlaybackUrl,
  youtubeThumbnailCandidates,
  youtubeThumbnailUrl,
  youtubeVideoId,
  youtubeWatchUrl,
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
];
for (const link of validLinks) check(`valid: ${link}`, () => assert.equal(youtubeVideoId(link), ID, link));

check('IDs with - and _ are kept exactly', () => {
  assert.equal(youtubeVideoId('https://youtu.be/a-B_c1D2e3F?si=x'), 'a-B_c1D2e3F');
  assert.equal(youtubeVideoId('https://www.youtube.com/watch?v=_o44fUbAv9I&si=x'), '_o44fUbAv9I');
});

const invalidLinks = [
  '',
  '   ',
  'not a url',
  'https://www.youtube.com/',
  'https://www.youtube.com/watch',
  'https://www.youtube.com/watch?v=',
  'https://www.youtube.com/watch?v=short',
  `https://www.youtube.com/watch?v=${ID}extra`,
  'https://www.youtube.com/watch?list=PL1234567890abcdef',
  'https://youtu.be/',
  'https://youtu.be/short',
  'https://www.youtube.com/live/',
  'https://www.youtube.com/shorts/',
  // Channels and profiles, including names that happen to be 11 characters long.
  'https://www.youtube.com/channel/UC1234567890abcdefghij',
  'https://www.youtube.com/@sirnetwork',
  'https://www.youtube.com/@SirNetwork1',
  'https://www.youtube.com/@sirnetwork/live',
  'https://www.youtube.com/@sirnetwork/videos',
  'https://www.youtube.com/c/SirNetwork',
  'https://www.youtube.com/user/SirNetwork1',
  'https://www.youtube.com/TaylorSwift',
  'https://youtube.com/SirNetwork1',
  `https://youtube.com/${ID}`,
  // Playlists.
  'https://www.youtube.com/playlist?list=PL1234567890',
  'https://www.youtube.com/playlist?list=PLabcdefghi',
  // Other path segments.
  'https://www.youtube.com/results?search_query=sir+network',
  'https://www.youtube.com/feed/subscriptions',
  `https://www.youtube.com/shorts/${ID}/extra`,
  `https://www.youtube.com/channel/${ID}`,
  // Not YouTube.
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
  assert.equal(youtubeVideoId('abcdefghijkl', { allowBareId: true }), null);
});
check('non-string input', () => {
  assert.equal(youtubeVideoId(undefined), null);
  assert.equal(youtubeVideoId(null), null);
  assert.equal(youtubeVideoId(42), null);
});

check('saved catalog sources read back, and show as watch links', () => {
  assert.equal(youtubePlaybackUrl(ID), `https://youtube.com/${ID}`);
  assert.equal(youtubeIdFromPlaybackUrl(`https://youtube.com/${ID}`), ID);
  assert.equal(youtubeIdFromPlaybackUrl(`https://youtu.be/${ID}`), ID);
  assert.equal(youtubeIdFromPlaybackUrl('https://youtube.com/short'), null);
  assert.equal(youtubeIdFromPlaybackUrl('https://cdn.example.com/clip.mp4'), null);
  assert.equal(youtubeWatchUrl(ID), `https://www.youtube.com/watch?v=${ID}`);
  assert.equal(youtubeVideoId(youtubeWatchUrl(ID)), ID);
});

check('looksLikeYoutubeLink spots YouTube links with no video', () => {
  for (const link of ['https://www.youtube.com/@sirnetwork', 'youtube.com/watch?v=short', 'https://youtu.be/', 'https://m.youtube.com/playlist?list=PL1', 'https://www.youtube.com/TaylorSwift']) assert.equal(looksLikeYoutubeLink(link), true, link);
  for (const link of ['', 'https://vimeo.com/1', 'https://cdn.example.com/youtube-clip.mp4', `https://example.com/watch?v=${ID}`, 'abc123def45', '/assets/video.mp4']) assert.equal(looksLikeYoutubeLink(link), false, link);
});

check('error message names the accepted formats', () => {
  assert.match(INVALID_YOUTUBE_URL_MESSAGE, /valid video ID/);
  assert.match(INVALID_YOUTUBE_URL_MESSAGE, /youtu\.be/);
});

check('thumbnail URLs and their priority', () => {
  assert.equal(youtubeThumbnailUrl(ID), `https://i.ytimg.com/vi/${ID}/maxresdefault.jpg`);
  assert.equal(youtubeThumbnailUrl(ID, 'hqdefault'), `https://i.ytimg.com/vi/${ID}/hqdefault.jpg`);
  assert.deepEqual(youtubeThumbnailCandidates(ID), [
    `https://i.ytimg.com/vi/${ID}/maxresdefault.jpg`,
    `https://i.ytimg.com/vi/${ID}/sddefault.jpg`,
    `https://i.ytimg.com/vi/${ID}/hqdefault.jpg`,
  ]);
});

check('parseYoutubeThumbnailUrl', () => {
  assert.deepEqual(parseYoutubeThumbnailUrl(`https://img.youtube.com/vi/${ID}/sddefault.jpg`), { id: ID, quality: 'sddefault' });
  assert.deepEqual(parseYoutubeThumbnailUrl(`https://i.ytimg.com/vi/${ID}/hqdefault.jpg`), { id: ID, quality: 'hqdefault' });
  assert.equal(parseYoutubeThumbnailUrl('https://cdn.example.com/thumb.jpg'), null);
  assert.equal(parseYoutubeThumbnailUrl('/api/live/catalog/media/abcdefghijklmnopqrstuvwx'), null);
  assert.equal(parseYoutubeThumbnailUrl(''), null);
});

// Thumbnail choice with a fake YouTube: `available` lists the sizes that exist; null means YouTube is unreachable.
async function resolvedWith(available) {
  const checked = [];
  const choice = await resolveYoutubeThumbnail(ID, async (url) => {
    checked.push(url.split('/').pop());
    return available === null ? null : available.some(name => url.endsWith(`/${name}.jpg`));
  });
  return { picked: choice.url.split('/').pop(), quality: choice.quality, verified: choice.verified, found: choice.found, checked };
}
const priorityCases = [
  [['maxresdefault', 'sddefault', 'hqdefault'], { picked: 'maxresdefault.jpg', quality: 'maxresdefault', verified: true, found: true, checked: ['maxresdefault.jpg'] }],
  [['sddefault', 'hqdefault'], { picked: 'sddefault.jpg', quality: 'sddefault', verified: true, found: true, checked: ['maxresdefault.jpg', 'sddefault.jpg'] }],
  [['hqdefault'], { picked: 'hqdefault.jpg', quality: 'hqdefault', verified: true, found: true, checked: ['maxresdefault.jpg', 'sddefault.jpg', 'hqdefault.jpg'] }],
  [[], { picked: 'hqdefault.jpg', quality: 'hqdefault', verified: true, found: false, checked: ['maxresdefault.jpg', 'sddefault.jpg', 'hqdefault.jpg'] }],
  [null, { picked: 'hqdefault.jpg', quality: 'hqdefault', verified: false, found: true, checked: ['maxresdefault.jpg'] }],
];
for (const [available, expected] of priorityCases) {
  assert.deepEqual(await resolvedWith(available), expected, `sizes available: ${JSON.stringify(available)}`);
  passed += 1;
}

if (process.env.SIR_TEST_NETWORK === '1') {
  // Real videos on YouTube, checked the same way the server does it (HEAD request; a missing size is a 404).
  const exists = async (url) => {
    try { return (await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(5000) })).ok; } catch { return null; }
  };
  const real = [
    ['dMFPfphEu7k', 'https://i.ytimg.com/vi/dMFPfphEu7k/maxresdefault.jpg', true], // has a max-resolution thumbnail
    ['_o44fUbAv9I', 'https://i.ytimg.com/vi/_o44fUbAv9I/sddefault.jpg', true], // no maxres, has sd
    ['jNQXAC9IVRw', 'https://i.ytimg.com/vi/jNQXAC9IVRw/hqdefault.jpg', true], // 2005 video: only hq
    ['AAAAAAAAAAA', 'https://i.ytimg.com/vi/AAAAAAAAAAA/hqdefault.jpg', false], // no such video
  ];
  for (const [id, url, found] of real) {
    const choice = await resolveYoutubeThumbnail(id, exists);
    assert.equal(choice.verified, true, `${id}: YouTube must be reachable for this check`);
    assert.equal(choice.url, url, id);
    assert.equal(choice.found, found, `${id} found`);
    passed += 1;
  }
  console.log('Network checks against i.ytimg.com passed.');
}

console.log(`YouTube thumbnail tests passed: ${passed}`);
