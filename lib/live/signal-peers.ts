import { dbAll, dbRun } from "@/lib/db";
import { societyLiveAccessForUser } from "@/lib/live/society-gate";

/** A viewer that stops checking in is closed by the publisher within this window. */
export const LIVE_SIGNAL_PEER_TTL_MS = 10_000;
const ENTITLEMENT_RECHECK_MS = 4_000;
const lastEntitlementCheck = new Map<string, number>();

type PeerRow = {
  viewer_id: string;
  user_id: number | null;
  identity_key: string;
  last_seen: number;
  revoked_at: number | null;
};

/**
 * Register the viewer id and the identity that owns it. The identity predicate on the upsert is important: a
 * different browser cannot reuse a known viewer id to replace or revoke the original viewer's row.
 */
export async function noteLiveSignalPeer(channel: string, viewerId: string, userId: number | null, identityKey: string) {
  const now = Date.now();
  await dbRun(
    `INSERT INTO live_signal_peers(channel,viewer_id,user_id,identity_key,last_seen,revoked_at)
     VALUES(?,?,?,?,?,NULL)
     ON CONFLICT(channel,viewer_id) DO UPDATE SET user_id=excluded.user_id,last_seen=excluded.last_seen,revoked_at=NULL
     WHERE live_signal_peers.identity_key=excluded.identity_key`,
    [channel, viewerId, userId, identityKey, now],
  );
}

/** Mark only the row owned by this request's identity. A spoofed viewer id cannot revoke another identity. */
export async function revokeLiveSignalPeer(channel: string, viewerId: string, identityKey: string) {
  await dbRun(
    "UPDATE live_signal_peers SET revoked_at=? WHERE channel=? AND viewer_id=? AND identity_key=?",
    [Date.now(), channel, viewerId, identityKey],
  );
}

/**
 * Reconcile every registered peer against the current server-side entitlement, then return the rows the publisher
 * should close. This query is database-backed, so a publisher request on any app instance sees the same decision.
 */
export async function takeRevokedLiveSignalPeers(request: Request, channel: string) {
  const now = Date.now();
  if (now - (lastEntitlementCheck.get(channel) ?? 0) >= ENTITLEMENT_RECHECK_MS) {
    lastEntitlementCheck.set(channel, now);
    const rows = await dbAll<PeerRow>("SELECT viewer_id,user_id,identity_key,last_seen,revoked_at FROM live_signal_peers WHERE channel=?", [channel]);
    for (const peer of rows) {
      const stale = now - Number(peer.last_seen || 0) > LIVE_SIGNAL_PEER_TTL_MS;
      const entitled = stale ? false : (await societyLiveAccessForUser(request, peer.user_id == null ? null : Number(peer.user_id))).allowed;
      if (stale || !entitled || peer.revoked_at != null) {
        await dbRun("UPDATE live_signal_peers SET revoked_at=COALESCE(revoked_at,?) WHERE channel=? AND viewer_id=?", [now, channel, peer.viewer_id]);
      }
    }
  }
  const revoked = await dbAll<{ viewer_id: string }>("SELECT viewer_id FROM live_signal_peers WHERE channel=? AND revoked_at IS NOT NULL", [channel]);
  if (revoked.length) await dbRun("DELETE FROM live_signal_peers WHERE channel=? AND revoked_at IS NOT NULL", [channel]);
  return revoked.map((row) => String(row.viewer_id));
}
