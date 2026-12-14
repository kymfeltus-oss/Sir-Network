import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync('public/index.html', 'utf8');

assert.match(
  source,
  /a\[href="#social\/directory"\],a\[href\^="#social\/directory~"\]\{display:none!important\}/,
  'deferred People routes must be hidden at runtime'
);
assert.match(
  source,
  /\[\['explore','Content'\],\['circles','Circles'\]\]/,
  'Explore must not render a People tab'
);
assert.doesNotMatch(
  source,
  /link\('social\/directory','Find people'/,
  'empty Following state must not link to deferred People search'
);
assert.doesNotMatch(
  source,
  /\['directory','People'\]/,
  'no active Explore navigation item may expose People search'
);
assert.doesNotMatch(
  source,
  /social\/accounts\?=/,
  'the deferred account-search endpoint must have no active frontend caller'
);
assert.match(source, /social\/explore/, 'Explore route remains available');
assert.match(source, /social\/profile/, 'Profile route remains available');
assert.match(source, /href="#discover"/, 'Discover navigation remains available');
assert.match(source, /@media\(max-width:700px\)/, 'mobile responsive rules remain present');

console.log('visible People deferred-entry regression: PASS');
