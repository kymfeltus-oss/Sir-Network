// Only pages opened with ?camera-debug in the address (e.g. /live/stream?camera-debug) store diagnostics.
// Read-only: prints the temporary browser-camera WebRTC diagnostics stored in live_camera_signals.
// Usage:  node scripts/read-camera-diagnostics.mjs [channel] [--minutes=10]
//   With DATABASE_URL set it reads that Postgres database; otherwise the local SQLite file (SIR_DB or data/sir.sqlite3).
//   Without a channel it uses the channel of the current camera session in live_stream_state.
// Output is event names, peer states, candidate types and counts only: never SDP, addresses or credentials.
import path from 'node:path';

const DIAGNOSTICS_TARGET = 'sir-diagnostics';
const args = process.argv.slice(2);
const minutes = Number(args.find((arg) => arg.startsWith('--minutes='))?.split('=')[1] ?? 10);
const channelArg = args.find((arg) => !arg.startsWith('--')) ?? null;
const since = Date.now() - minutes * 60 * 1000;

async function query() {
  if (process.env.DATABASE_URL) {
    const { default: postgres } = await import('postgres');
    const sql = postgres(process.env.DATABASE_URL, { max: 1, prepare: false });
    try {
      const state = await sql`SELECT publisher_channel FROM live_stream_state WHERE id='current_event'`;
      const channel = channelArg ?? state[0]?.publisher_channel ?? null;
      if (!channel) return { channel, rows: [], other: [] };
      const rows = await sql`SELECT sender_id, payload, created FROM live_camera_signals WHERE channel=${channel} AND target_id=${DIAGNOSTICS_TARGET} AND created>${since} ORDER BY created ASC`;
      const other = await sql`SELECT payload, target_id, created FROM live_camera_signals WHERE channel=${channel} AND (target_id IS NULL OR target_id<>${DIAGNOSTICS_TARGET}) AND created>${since} ORDER BY created ASC`;
      return { channel, rows, other };
    } finally {
      await sql.end({ timeout: 5 });
    }
  }
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(process.env.SIR_DB || path.join(process.cwd(), 'data', 'sir.sqlite3'), { readOnly: true });
  try {
    const channel = channelArg ?? db.prepare("SELECT publisher_channel FROM live_stream_state WHERE id='current_event'").get()?.publisher_channel ?? null;
    if (!channel) return { channel, rows: [], other: [] };
    const rows = db.prepare('SELECT sender_id, payload, created FROM live_camera_signals WHERE channel=? AND target_id=? AND created>? ORDER BY created ASC').all(channel, DIAGNOSTICS_TARGET, since);
    const other = db.prepare('SELECT payload, target_id, created FROM live_camera_signals WHERE channel=? AND (target_id IS NULL OR target_id<>?) AND created>? ORDER BY created ASC').all(channel, DIAGNOSTICS_TARGET, since);
    return { channel, rows, other };
  } finally {
    db.close();
  }
}

const parse = (value) => (typeof value === 'string' ? JSON.parse(value) : value);
const short = (id) => (typeof id === 'string' ? id.replace(/^(owner-publisher|viewer)-/, '$1:').slice(0, 20) : '-');
const SAFE_KEYS = new Set(['viewer', 'attempt', 'reason', 'connectionState', 'iceConnectionState', 'iceGatheringState', 'signalingState', 'candidateType', 'protocol', 'kind', 'muted', 'readyState', 'withStream', 'ok', 'status', 'queuedIce', 'error', 'errorCode', 'width', 'height', 'frameRate', 'facingMode', 'bitrate', 'stun', 'turn', 'failures', 'state', 'offerId', 'publisher', 'server']);

const { channel, rows, other } = await query();
if (!channel) {
  console.log('No camera channel: pass one as the first argument.');
  process.exit(0);
}
console.log(`channel ${channel.slice(0, 24)}…  last ${minutes} min  (${process.env.DATABASE_URL ? 'postgres' : 'sqlite'})`);

const signalCounts = {};
for (const row of other) {
  const type = parse(row.payload)?.type ?? 'unknown';
  const key = `${type}${row.target_id ? '' : ' (untargeted)'}`;
  signalCounts[key] = (signalCounts[key] ?? 0) + 1;
}
console.log('signals:', signalCounts);

const start = rows.length > 0 ? Number(rows[0].created) : 0;
const milestones = {};
for (const row of rows) {
  const payload = parse(row.payload);
  if (payload?.type !== 'diag') continue;
  const data = Object.fromEntries(Object.entries(payload.data ?? {}).filter(([key]) => SAFE_KEYS.has(key)));
  const key = `${payload.role} ${payload.event}`;
  milestones[key] = (milestones[key] ?? 0) + 1;
  const seconds = ((Number(row.created) - start) / 1000).toFixed(1).padStart(6);
  console.log(`${seconds}s ${payload.role.padEnd(9)} ${short(payload.clientId).padEnd(20)} ${payload.event.padEnd(26)} ${Object.keys(data).length ? JSON.stringify(data) : ''}`);
}

const want = [
  'publisher offer-created', 'viewer offer-received', 'viewer answer-sent', 'publisher answer-applied',
  'viewer remote-ice-applied', 'publisher remote-ice-applied', 'viewer remote-track', 'viewer remote-stream-attached', 'viewer media-connected',
];
console.log('\nchecklist:');
for (const key of want) console.log(`  ${milestones[key] ? 'yes' : 'NO '}  ${key}${milestones[key] ? ` (${milestones[key]})` : ''}`);
