import fs from 'node:fs';
import path from 'node:path';
import postgres from 'postgres';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is required for the disposable PostgreSQL Live regression.');

const sql = postgres(url, { max: 1, prepare: false });
const liveSchema = fs.readFileSync(path.join(process.cwd(), 'db', 'schema.live.postgres.sql'), 'utf8');

try {
  await sql.unsafe(liveSchema);
  await sql.unsafe(liveSchema);

  const expected = ['live_stream_state', 'sir_live_chat_messages', 'live_camera_signals', 'event_countdown_config', 'owner_graphics_presets', 'owner_graphics_global_theme'];
  const rows = await sql`SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name = ANY(${sql.array(expected)})`;
  if (rows.length !== expected.length) throw new Error(`Live schema table count mismatch: ${rows.length}/${expected.length}.`);

  await sql`INSERT INTO live_stream_state (id, is_live, current_state, active_source, publish_mode, publish_status, playback_status, concert_title, headliner_name) VALUES ('current_event', false, 'offline', 'offline', 'none', 'offline', 'unconfigured', 'Postgres Test Live', 'Postgres Test') ON CONFLICT (id) DO UPDATE SET concert_title=excluded.concert_title, headliner_name=excluded.headliner_name`;
  await sql`UPDATE live_stream_state SET publish_mode='external_hls', publish_status='publishing', playback_status='live', is_live=true, current_state='live', active_source='primary', primary_playback_url='https://provider.invalid/live.m3u8', playback_url='https://provider.invalid/live.m3u8' WHERE id='current_event'`;
  const state = await sql`SELECT is_live, current_state, publish_mode, playback_status, primary_playback_url FROM live_stream_state WHERE id='current_event'`;
  if (!state[0]?.is_live || state[0]?.current_state !== 'live' || state[0]?.publish_mode !== 'external_hls') throw new Error('Live state transition did not persist.');

  const user = await sql`INSERT INTO users(email,handle,name,password,created,admin,role) VALUES ('live-postgres-test@example.invalid','live_postgres_test','Live Postgres Test','test-only',extract(epoch from now())::bigint,true,'owner') ON CONFLICT(email) DO UPDATE SET admin=true,role='owner' RETURNING id`;
  await sql`INSERT INTO sir_live_chat_messages(user_id,body,created) VALUES (${user[0].id},'test-only chat message',(extract(epoch from now())*1000)::bigint)`;
  await sql`INSERT INTO event_countdown_config(id,headline,eyebrow,subtitle,start_time,end_time,schedule_timezone,status_label,cta_label_waiting,cta_label_live,helper_text) VALUES ('current_event','Test headline','Test eyebrow','Test subtitle',now()+interval '1 hour',now()+interval '2 hours','America/Chicago','WAITING','WAIT','LIVE','Test-only configuration') ON CONFLICT(id) DO UPDATE SET headline=excluded.headline`;
  await sql`INSERT INTO owner_graphics_presets(id,type,content_primary,is_active_on_stream,updated_by) VALUES ('live-postgres-test','LOWER_THIRD','Test lower third',true,'test') ON CONFLICT(id) DO UPDATE SET is_active_on_stream=true`;
  const persisted = await sql`SELECT (SELECT count(*) FROM sir_live_chat_messages) AS chat_count, (SELECT count(*) FROM event_countdown_config) AS countdown_count, (SELECT count(*) FROM owner_graphics_presets) AS graphics_count`;
  if (Number(persisted[0].chat_count) < 1 || Number(persisted[0].countdown_count) < 1 || Number(persisted[0].graphics_count) < 1) throw new Error('Live production persistence checks failed.');

  await sql`UPDATE live_stream_state SET is_live=false,current_state='offline',active_source='offline',playback_url=null,publish_mode='none',publish_status='offline',playback_status='unconfigured' WHERE id='current_event'`;
  console.log(JSON.stringify({ status: 'PASS', schemaTables: expected.length, schemaIdempotent: true, statePersistence: true, authRoleColumns: true, chatPersistence: true, countdownPersistence: true, graphicsPersistence: true, offlineTransition: true }));
} finally {
  await sql.end({ timeout: 5 });
}
