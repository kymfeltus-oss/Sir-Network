import { databaseMode, dbGet, dbRun, ensureDatabaseSchema } from '@/lib/db';

/* Audience tracking behind the Sponsor report: visits to the live page, peak viewers, post impressions and replay views.
   Counts only: a visit is a random per-tab id, and a view is a daily total per post or replay. No member is stored. */

const TABLES = ['live_audience_visits', 'live_audience_peaks', 'content_views_daily'];

/** Same statements as db/schema.live.postgres.sql. BIGINT is an integer in SQLite too. */
const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS live_audience_visits(session_id TEXT NOT NULL,viewer_id TEXT NOT NULL,first_seen BIGINT NOT NULL,last_seen BIGINT NOT NULL,watched_ms BIGINT NOT NULL DEFAULT 0,PRIMARY KEY(session_id,viewer_id))',
  'CREATE INDEX IF NOT EXISTS live_audience_visits_first_seen ON live_audience_visits(first_seen)',
  'CREATE TABLE IF NOT EXISTS live_audience_peaks(session_id TEXT PRIMARY KEY,peak_viewers INTEGER NOT NULL,peak_at BIGINT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS content_views_daily(kind TEXT NOT NULL,day INTEGER NOT NULL,target_id BIGINT NOT NULL,views BIGINT NOT NULL DEFAULT 0,PRIMARY KEY(kind,day,target_id))',
];

/** network_settings row holding the moment counting began (epoch seconds). */
const STARTED_KEY = 'audience_tracking_started';

const RETRY_MS = 60_000;
let ready = false;
let pending: Promise<boolean> | null = null;
let failedAt = 0;

/** PostgreSQL only: one cheap read, so a new server instance normally writes nothing here. */
async function tablesPresent() {
  const row = await dbGet<{ ready: boolean }>(`SELECT ${TABLES.map(table => `to_regclass('${table}') IS NOT NULL`).join(' AND ')} AS ready`);
  return Boolean(row?.ready);
}

/**
 * Creates the tracking tables on first use (ensureDatabaseSchema skips an existing PostgreSQL database). Never throws:
 * false means tracking is off for now, so the live page and feed carry on without it. A failure is retried after a minute.
 */
export function audienceTrackingReady(): Promise<boolean> {
  if (ready) return Promise.resolve(true);
  if (Date.now() - failedAt < RETRY_MS) return Promise.resolve(false);
  pending ??= (async () => {
    try {
      await ensureDatabaseSchema();
      const postgres = databaseMode() === 'postgres';
      if (!postgres || !await tablesPresent()) {
        try {
          for (const statement of SCHEMA) await dbRun(statement);
        } catch (error) {
          // Two server instances can create the same table at once; the loser finds it there.
          if (!postgres || !await tablesPresent()) throw error;
        }
      }
      if (!await audienceTrackingStart()) await dbRun('INSERT INTO network_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO NOTHING', [STARTED_KEY, String(Math.floor(Date.now() / 1000))]);
      ready = true;
    } catch (error) {
      failedAt = Date.now();
      console.error('Audience tracking is unavailable:', error instanceof Error ? error.message : error);
    }
    return ready;
  })().finally(() => { pending = null; });
  return pending;
}

/** The longest gap between two heartbeats that still counts as watching (browsers slow a background tab to one a minute). */
const WATCH_GAP_MS = 90_000;

/** For an upsert of one heartbeat: adds the time since the previous one to the visit. */
export const VISIT_CONFLICT_SQL = `ON CONFLICT(session_id,viewer_id) DO UPDATE SET
  watched_ms=live_audience_visits.watched_ms+CASE WHEN excluded.last_seen-live_audience_visits.last_seen BETWEEN 0 AND ${WATCH_GAP_MS} THEN excluded.last_seen-live_audience_visits.last_seen ELSE 0 END,
  last_seen=CASE WHEN excluded.last_seen>live_audience_visits.last_seen THEN excluded.last_seen ELSE live_audience_visits.last_seen END`;

/** Called only when the count passes the stored peak, so a steady audience writes nothing. */
export async function recordPeakViewers(sessionId: string, viewers: number, at: number) {
  await dbRun(
    `INSERT INTO live_audience_peaks(session_id,peak_viewers,peak_at) VALUES(?,?,?)
     ON CONFLICT(session_id) DO UPDATE SET peak_viewers=excluded.peak_viewers,peak_at=excluded.peak_at WHERE excluded.peak_viewers>live_audience_peaks.peak_viewers`,
    [sessionId, viewers, at]);
}

export const MAX_POSTS_PER_REPORT = 50;
const DAY_MS = 86_400_000;

/** Adds one view per post and replay. Ids that are not a published post or an active replay are ignored. */
export async function recordContentViews(posts: number[], replay: number | null) {
  if (!posts.length && !replay) return;
  if (!await audienceTrackingReady()) throw new Error('tracking is off for now.');
  const day = Math.floor(Date.now() / DAY_MS);
  const add = 'ON CONFLICT(kind,day,target_id) DO UPDATE SET views=content_views_daily.views+1';
  // Rows are taken in id order so that two overlapping batches cannot deadlock.
  if (posts.length) await dbRun(
    `INSERT INTO content_views_daily(kind,day,target_id,views)
     SELECT 'post',${day},id,1 FROM records WHERE id IN (${posts.map(() => '?').join(',')}) AND kind='post' AND state='published' ORDER BY id ${add}`, posts);
  if (replay) await dbRun(
    `INSERT INTO content_views_daily(kind,day,target_id,views)
     SELECT 'replay',${day},id,1 FROM live_catalog_videos WHERE id=? AND status='active' ${add}`, [replay]);
}

/** When counting began (epoch seconds), so the report can say which part of a period it covers. */
export async function audienceTrackingStart() {
  const row = await dbGet<{ value: string }>('SELECT value FROM network_settings WHERE key=?', [STARTED_KEY]);
  return row ? Number(row.value) : null;
}
