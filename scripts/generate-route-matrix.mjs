import fs from 'node:fs/promises';

const source = await fs.readFile('server.py', 'utf8');
const client = await fs.readFile('public/index.html', 'utf8');
const lines = source.split(/\r?\n/);
const routes = [];
const methods = ['get', 'post', 'put', 'patch', 'delete'];
for (let i = 0; i < lines.length; i += 1) {
  const match = lines[i].match(/^@app\.(get|post|put|patch|delete)\('([^']+)'\)/);
  if (!match) continue;
  const block = [];
  for (let j = i + 1; j < lines.length && !/^@app\.(get|post|put|patch|delete)\('([^']+)'\)/.test(lines[j]); j += 1) block.push(lines[j]);
  const handler = lines.slice(i + 1, i + 8).join('\n').match(/(?:async )?def\s+(\w+)\s*\(/)?.[1] || 'inline handler';
  const body = block.join('\n');
  const auth = body.includes('admin_actor') ? 'admin' : body.includes('actor(c,r,False)') ? 'optional session' : body.includes('actor(c,r') || body.includes('actor(c,u') ? 'session required' : 'public / webhook / helper-dependent';
  const tables = [...new Set([...body.matchAll(/(?:FROM|JOIN|INTO|UPDATE|TABLE)\s+([a-z_][a-z0-9_]*)/gi)].map(m => m[1].toLowerCase()))];
  const callerNeedle = match[2].replace(/\{[^}]+\}/g, '').replace(/^\/api\//, '');
  const callers = [...new Set([...client.matchAll(/api\(['"`]([^'"`?]+)/g)].map(m => m[1]).filter(value => value === callerNeedle || value.startsWith(`${callerNeedle}/`) || callerNeedle.startsWith(`${value}/`)))];
  routes.push({ method: match[1].toUpperCase(), endpoint: match[2], handler, auth, tables: tables.length ? tables.join(', ') : 'helper-dependent / none found in block', caller: callers.length ? callers.join(', ') : 'not found in public/index.html' });
}

const migrated = new Set([
  'GET /api/me', 'POST /api/register', 'POST /api/login', 'POST /api/logout', 'POST /api/profile', 'POST /api/channel',
  'PATCH /api/users/me/onboarding', 'GET /api/auth/check-username', 'POST /api/users/me/avatar', 'GET /api/launch',
  'POST /api/launch/rsvp', 'GET /api/discovery', 'GET /api/discovery/content', 'GET /api/discovery/creators', 'GET /api/discovery/founder',
  'GET /api/channels', 'GET /api/catalog', 'GET /api/records', 'POST /api/records', 'GET /api/records/{rid}', 'PUT /api/records/{rid}',
  'GET /api/records/{rid}/comments', 'POST /api/records/{rid}/comments', 'POST /api/records/{rid}/action', 'GET /api/discovery/record/{rid}/state',
  'GET /api/users/suggested', 'POST /api/users/{user_id}/follow', 'POST /api/follow/{cid}', 'GET /api/stream/status', 'GET /api/live/spotlight',
  'GET /api/health', 'GET /api/social/feed', 'GET /api/social/topics', 'GET /api/social/summary', 'POST /api/social/posts', 'GET /api/social/posts/{rid}',
  'PUT /api/social/posts/{rid}', 'GET /api/social/profile', 'PUT /api/social/profile'
]);

const exact = {
  'GET /api/me': ['session required', 'users, channels, brands, sessions', 'sir_session cookie', '{user, channel, brand, onboarding_required, capabilities}; 401 when missing/invalid', 'public/index.html: refreshMe on boot'],
  'POST /api/register': ['public', 'users, user_privacy_preferences, email_verification_tokens', '{email, handle, name, password, birthDate, termsAccepted, privacyAcknowledged; optional consent flags}', '201: {verificationRequired, email, user}; no session cookie until email verification; 503 when email delivery is unavailable', 'public/index.html: auth form'],
  'POST /api/login': ['public', 'users, sessions', '{email, password}', 'user object; HttpOnly sir_session cookie', 'public/index.html: auth form'],
  'POST /api/logout': ['session optional', 'sessions', 'empty JSON', '{ok:true}; expired HttpOnly cookie', 'public/index.html: logout action'],
  'PATCH /api/users/me/onboarding': ['session required', 'users, audit', '{display_name,bio,website_url,interests,role,complete}', '{user,onboarding_completed}', 'public/index.html: onboardingSave'],
  'POST /api/profile': ['session required', 'users', '{name,bio,interests,alerts}', '{ok:true}', 'public/index.html: profile form'],
  'POST /api/channel': ['session required', 'channels, audit', '{name,handle,bio,category}', '{ok:true}', 'public/index.html: creator form'],
  'GET /api/discovery': ['optional session', 'records, channels, users, blocks', '?scope=public|following', '{broadcasts,stories,events,latest,channels}', 'public/index.html: discover boot'],
  'GET /api/launch': ['optional session', 'network_settings, launch_rsvps', 'none', 'launch copy + rsvp', 'public/index.html: discover boot'],
  'GET /api/social/feed': ['optional/session by view', 'records, users, actions, blocks', '?view,q,before,limit', '{items,next}', 'public/index.html: social boot']
};

const header = '# SIR NETWORK route matrix\n\nGenerated from `server.py` and the current `public/index.html` callers. `Next.js status` is PASS only for the migrated rows below; rows marked DEFERRED remain 501 JSON and are not parity claims.\n\n| Method | Endpoint | Legacy handler | Auth | Database tables touched | Request structure | Response structure | Frontend callers | Next.js status |\n|---|---|---|---|---|---|---|---|---|';
const body = routes.map(route => {
  const key = `${route.method} ${route.endpoint}`;
  const override = exact[key];
  const [auth, tables, request, response, caller] = override || [route.auth, route.tables, route.method === 'GET' ? 'query parameters / none' : 'JSON body (legacy handler)', 'JSON response defined by legacy handler', route.caller];
  const status = migrated.has(key) ? 'PASS — migrated contract' : 'DEFERRED — explicit 501';
  return `| ${route.method} | \`${route.endpoint}\` | \`${route.handler}\` | ${auth} | ${tables} | ${request} | ${response} | ${caller} | ${status} |`;
}).join('\n');
const footer = `\n\n## Initial boot contract\n\n` +
  '- `GET /api/me` preserves the authoritative FastAPI shape for an authenticated session: `user`, `channel`, `brand`, `onboarding_required`, and `capabilities`. Missing or invalid sessions return `401`; database configuration/availability failures return `503`.\n' +
  '- No production SQLite path is used on Vercel. Without `DATABASE_URL`, account data routes return an explicit 503 configuration status.\n' +
  '- The legacy `server.py` remains in place as the behavioral reference.\n';
await fs.mkdir('docs', { recursive: true });
await fs.writeFile('docs/route-matrix.md', `${header}\n${body}${footer}`);
console.log(`Wrote ${routes.length} route rows to docs/route-matrix.md`);
