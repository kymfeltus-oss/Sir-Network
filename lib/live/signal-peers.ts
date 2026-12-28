import { dbAll, dbGet, dbRun } from "@/lib/db";
import { societyLiveAccessForUsers } from "@/lib/live/society-gate";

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
 * Claims a viewer id for the identity asking, or renews its claim. False when the id belongs to someone else: the caller
 * must then neither store nor return a signal for it. One statement, so two browsers cannot both win a new id.
 * `identityKeys` are all the ways this request can prove who it is, the one to record first.
 */
export async function claimLiveSignalPeer(channel: string, viewerId: string, userId: number | null, identityKeys: string[]) {
  const now = Date.now();
  const owned = await dbGet<{ viewer_id: string }>(
    `INSERT INTO live_signal_peers(channel,viewer_id,user_id,identity_key,last_seen,revoked_at)
     VALUES(?,?,?,?,?,NULL)
     ON CONFLICT(channel,viewer_id) DO UPDATE SET user_id=excluded.user_id,last_seen=excluded.last_seen,revoked_at=NULL
     WHERE live_signal_peers.identity_key IN (${identityKeys.map(() => "?").join(",")})
     RETURNING viewer_id`,
    [channel, viewerId, userId, identityKeys[0], now, ...identityKeys],
  );
  return Boolean(owned);
}

/** Mark only the row owned by this request's identity. A spoofed viewer id cannot revoke another identity. */
export async function revokeLiveSignalPeer(channel: string, viewerId: string, identityKeys: string[]) {
  await dbRun(
    `UPDATE live_signal_peers SET revoked_at=? WHERE channel=? AND viewer_id=? AND last_seen>0 AND identity_key IN (${identityKeys.map(() => "?").join(",")})`,
    [Date.now(), channel, viewerId, ...identityKeys],
  );
}

/**
 * Reconcile every registered peer against the current server-side entitlement, then return the rows the publisher
 * should close: `revokedViewerIds`, each told once, right away. `openViewerIds`, every few seconds, names all who may stay
 * connected, so a publisher that never got the first answer still closes everyone else. This query is database-backed, so a publisher request on any app instance sees the same decision.
 * A row already returned is kept with last_seen 0, not deleted: its viewer id stays taken, so nobody else can claim it and
 * read what was sent to it. Its own viewer can come back. forgetClosedLiveSignalPeers removes it once its signals are gone.
 */
export async function takeRevokedLiveSignalPeers(channel: string) {
  const now = Date.now();
  let openViewerIds: string[] | undefined;
  if (now - (lastEntitlementCheck.get(channel) ?? 0) >= ENTITLEMENT_RECHECK_MS) {
    lastEntitlementCheck.set(channel, now);
    const rows = await dbAll<PeerRow>("SELECT viewer_id,user_id,identity_key,last_seen,revoked_at FROM live_signal_peers WHERE channel=? AND last_seen>0", [channel]);
    const seen = rows.filter((peer) => peer.revoked_at == null && now - Number(peer.last_seen || 0) <= LIVE_SIGNAL_PEER_TTL_MS);
    const { everyone, allowed } = await societyLiveAccessForUsers(seen.flatMap((peer) => peer.user_id == null ? [] : [Number(peer.user_id)]))
      // Not checked: the next request checks again, instead of answering as if it had been.
      .catch((error) => { lastEntitlementCheck.delete(channel); throw error; });
    const open = new Set(seen.filter((peer) => everyone || (peer.user_id != null && allowed.has(Number(peer.user_id)))).map((peer) => String(peer.viewer_id)));
    const closing = rows.filter((peer) => !open.has(String(peer.viewer_id)));
    if (closing.length) await dbRun(`UPDATE live_signal_peers SET revoked_at=COALESCE(revoked_at,?) WHERE channel=? AND viewer_id IN (${closing.map(() => "?").join(",")})`, [now, channel, ...closing.map((peer) => peer.viewer_id)]);
    openViewerIds = [...open];
  }
  const revoked = await dbAll<{ viewer_id: string }>("UPDATE live_signal_peers SET last_seen=0 WHERE channel=? AND revoked_at IS NOT NULL AND last_seen>0 RETURNING viewer_id", [channel]);
  return { revokedViewerIds: revoked.map((row) => String(row.viewer_id)), openViewerIds };
}

/** Frees the ids of viewers closed before `before`. */
export async function forgetClosedLiveSignalPeers(before: number) {
  await dbRun("DELETE FROM live_signal_peers WHERE revoked_at IS NOT NULL AND revoked_at<?", [before]);
}
