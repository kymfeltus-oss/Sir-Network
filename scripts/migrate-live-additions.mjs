// Adds the live columns and tables that a database created before the Society gate, the gift goal or sending to other platforms is missing, and the live/test mark on coin purchases. Safe to run again.
// Run it as a role that owns live_stream_state, or one that administers the owning role (Neon's neondb_owner): then the
// owning role is borrowed for this one transaction and handed back at the end of it.
import postgres from 'postgres';

const url = process.env.DATABASE_URL || process.env.DATABASE_URL_DATABASE_URL || process.env.DATABASE_URL_POSTGRES_URL || process.env.POSTGRES_URL;
const missing = async sql => (await sql`
  SELECT to_regclass('public.live_stream_state') IS NULL AS no_state,
    NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('public.live_stream_state') AND attname = 'publisher_user_id' AND NOT attisdropped) AS column_missing,
    to_regclass('public.live_sessions') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('public.live_sessions') AND attname = 'like_count' AND NOT attisdropped) AS goal_missing,
    to_regclass('public.coin_purchases') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('public.coin_purchases') AND attname = 'livemode' AND NOT attisdropped) AS mode_missing,
    to_regclass('public.live_signal_peers') IS NULL AS table_missing,
    to_regclass('public.stream_destinations') IS NULL OR to_regclass('public.live_relays') IS NULL AS sending_missing`)[0];

if (!url) {
  console.error('BLOCKED: DATABASE_URL is not configured; nothing was changed.');
  process.exitCode = 2;
} else {
  const sql = postgres(url, { max: 1, connect_timeout: 15, onnotice: () => {} });
  try {
    const before = await missing(sql);
    if (before.no_state) throw new Error('live_stream_state does not exist here. Run npm run db:migrate first.');
    if (!before.column_missing && !before.table_missing && !before.goal_missing && !before.mode_missing && !before.sending_missing) {
      console.log('PASS: the live additions are already there; nothing changed.');
    } else {
      await sql.begin(async tx => {
        await tx`SET LOCAL lock_timeout = '10s'`;
        const [role] = await tx`
          SELECT current_user AS me, r.rolname AS owner, r.rolname = current_user AS is_owner, pg_has_role(current_user, r.oid, 'SET') AS can_set
          FROM pg_class c JOIN pg_roles r ON r.oid = c.relowner WHERE c.oid = 'public.live_stream_state'::regclass`;
        const borrow = !role.is_owner && !role.can_set;
        if (borrow) await tx`GRANT ${tx(role.owner)} TO ${tx(role.me)} WITH INHERIT FALSE, SET TRUE`;
        if (!role.is_owner) await tx`SET LOCAL ROLE ${tx(role.owner)}`;
        await tx`ALTER TABLE public.live_stream_state ADD COLUMN IF NOT EXISTS publisher_user_id BIGINT`;
        await tx`CREATE TABLE IF NOT EXISTS public.live_signal_peers(channel TEXT NOT NULL,viewer_id TEXT NOT NULL,user_id BIGINT,identity_key TEXT NOT NULL,last_seen BIGINT NOT NULL,revoked_at BIGINT,PRIMARY KEY(channel,viewer_id))`;
        await tx`CREATE INDEX IF NOT EXISTS live_signal_peers_channel_seen ON public.live_signal_peers(channel,last_seen)`;
        if (before.goal_missing) await tx`ALTER TABLE public.live_sessions ADD COLUMN IF NOT EXISTS goal_title TEXT,ADD COLUMN IF NOT EXISTS goal_target_cents BIGINT NOT NULL DEFAULT 0,ADD COLUMN IF NOT EXISTS goal_current_cents BIGINT NOT NULL DEFAULT 0,ADD COLUMN IF NOT EXISTS top_gifter_name TEXT,ADD COLUMN IF NOT EXISTS top_gifter_cents BIGINT NOT NULL DEFAULT 0,ADD COLUMN IF NOT EXISTS latest_gifter_name TEXT,ADD COLUMN IF NOT EXISTS latest_gift_cents BIGINT NOT NULL DEFAULT 0,ADD COLUMN IF NOT EXISTS like_count BIGINT NOT NULL DEFAULT 0`;
        if (before.mode_missing) await tx`ALTER TABLE public.coin_purchases ADD COLUMN IF NOT EXISTS livemode BOOLEAN`;
        if (before.sending_missing) {
          await tx`CREATE TABLE IF NOT EXISTS public.stream_destinations(id BIGSERIAL PRIMARY KEY,platform TEXT NOT NULL,server_url TEXT NOT NULL,key_sealed TEXT NOT NULL DEFAULT '',key_ending TEXT NOT NULL DEFAULT '',title TEXT NOT NULL DEFAULT '',active INTEGER NOT NULL DEFAULT 0,per_show INTEGER NOT NULL DEFAULT 0,created BIGINT NOT NULL,updated BIGINT NOT NULL,updated_by BIGINT)`;
          await tx`CREATE TABLE IF NOT EXISTS public.live_relays(session_id TEXT PRIMARY KEY,room TEXT NOT NULL,egress_id TEXT,status TEXT NOT NULL,targets TEXT NOT NULL DEFAULT '[]',detail TEXT NOT NULL DEFAULT '',created BIGINT NOT NULL,updated BIGINT NOT NULL)`;
        }
        if (!role.is_owner) await tx`RESET ROLE`;
        if (borrow) await tx`REVOKE ${tx(role.owner)} FROM ${tx(role.me)}`;
      });
      const after = await missing(sql);
      if (after.column_missing || after.table_missing || after.goal_missing || after.mode_missing || after.sending_missing) throw new Error('The additions are still missing.');
      console.log('PASS: the live additions were applied.');
    }
  } catch (error) {
    console.error('FAILED, nothing was changed:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  } finally { await sql.end({ timeout: 5 }); }
}
