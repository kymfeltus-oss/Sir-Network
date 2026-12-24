/* A database made before "send the live to other platforms" lacks its two tables. The app, or `npm run db:live`, must add
   them and change nothing else. Needs a throwaway PostgreSQL that `npm run db:migrate` has set up:
   SIR_TEST_POSTGRES=postgres://…@127.0.0.1/name node --experimental-transform-types scripts/test-relay-tables.mjs */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import postgres from 'postgres';
import { engine, load, request } from './lib/direct.mjs';

if (engine !== 'postgres') { console.log('SKIPPED: only PostgreSQL databases can lack these tables. Set SIR_TEST_POSTGRES.'); process.exit(0); }
const url = process.env.SIR_TEST_POSTGRES;
const sql = postgres(url, { max: 1, onnotice() {} });
let failed = 0;
const check = async (name, work) => { try { await work(); console.log(`PASS ${name}`); } catch (error) { failed += 1; console.log(`FAIL ${name}: ${error.message}`); } };
const shape = () => sql`SELECT table_name,column_name,data_type,is_nullable,column_default FROM information_schema.columns
  WHERE table_schema='public' AND table_name IN ('stream_destinations','live_relays') ORDER BY 1,2`.then((found) => JSON.stringify(found));
const older = () => sql`DROP TABLE IF EXISTS stream_destinations,live_relays`;

try {
  const complete = await shape();
  assert.match(complete, /live_relays/, 'Run npm run db:migrate on the throwaway database first.');
  await older();
  const accounts = await sql`SELECT COUNT(*)::int AS n FROM users`;

  // Every route signs the owner in first, and that prepares the database.
  const { currentUser } = await load('lib/auth.ts');
  await currentUser(request('/api/owner/destinations', { cookie: 'sir_session=none' }));
  const { listDestinations, destinationUrls } = await load('lib/live/destinations.ts');
  const { relaySnapshot, stopRelay, relayIsUsing } = await load('lib/live/relay.ts');
  await check('the platform list opens', async () => assert.deepEqual((await listDestinations()).destinations, []));
  await check('the relay status can be read', async () => assert.equal((await relaySnapshot()).phase, 'off'));
  await check('platform addresses can be read', async () => assert.deepEqual((await destinationUrls()).all, []));
  await check('ending a live reaches the relay', async () => { await stopRelay(); assert.equal(await relayIsUsing(1), false); });
  await check('the tables are exactly those of a new database', async () => assert.ok(await shape() === complete, 'they differ'));
  await check('no account was touched', async () => assert.deepEqual(await sql`SELECT COUNT(*)::int AS n FROM users`, accounts));

  const migrate = () => spawnSync(process.execPath, ['scripts/migrate-live-additions.mjs'], { env: { ...process.env, DATABASE_URL: url }, encoding: 'utf8', timeout: 30_000 });
  await older();
  await check('npm run db:live adds them too', async () => { const run = migrate(); assert.equal(run.status, 0, run.stderr); assert.ok(await shape() === complete, 'they differ'); });
  await check('running it again keeps what is saved', async () => {
    await sql`INSERT INTO live_relays(session_id,room,status,created,updated) VALUES('kept','room','ended',1,1)`;
    assert.match(migrate().stdout, /nothing changed/);
    assert.equal((await sql`SELECT COUNT(*)::int AS n FROM live_relays WHERE session_id='kept'`)[0].n, 1);
    await sql`DELETE FROM live_relays WHERE session_id='kept'`;
  });
} catch (error) { failed += 1; console.log(`FAIL setup: ${error.message}`); }
await sql.end();
console.log(failed ? `${failed} FAILED` : 'ALL PASS');
process.exit(failed ? 1 : 0);
