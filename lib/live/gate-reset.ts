import { dbGet, dbRun } from "@/lib/db";

/* The Society live gate (society_live_gate) is chosen for one broadcast. These put it back to public once that
   broadcast is over; otherwise one members-only show would keep asking for a membership at every live after it. */

/** A broadcast that comes back within this time is the same show: the camera dropped out, and it has to stay
    members-only. */
const SAME_SHOW_MS = 30 * 60 * 1000;

async function clearFinishedGate(endedForMs: number): Promise<void> {
  try {
    const gate = await dbGet<{ min_tier_rank: number; updated: number }>("SELECT min_tier_rank,updated FROM society_live_gate WHERE id=?", ["current"]);
    if (!gate || Number(gate.min_tier_rank) <= 0) return;
    const last = await dbGet<{ ended_at: number | null }>("SELECT MAX(ended_at) AS ended_at FROM live_sessions WHERE status=?", ["ended"]);
    const endedAt = Number(last?.ended_at || 0);
    // Chosen after the last broadcast ended, it is for the next one.
    if (!endedAt || Number(gate.updated) * 1000 > endedAt || Date.now() - endedAt < endedForMs) return;
    await dbRun("UPDATE society_live_gate SET min_tier_rank=0,updated=? WHERE id=? AND updated=?", [Math.floor(Date.now() / 1000), "current", gate.updated]);
  } catch (error) {
    // It stays as it was, which never opens a members-only broadcast. The next check tries again.
    console.error("[society live] The audience could not be set back to public:", error instanceof Error ? error.message : error);
  }
}

/** The owner ended the broadcast. Call it once the live session has ended. */
export const resetSocietyLiveGate = () => clearFinishedGate(0);

/** Clears a choice left over from a broadcast that ended by itself. Only call it while nothing is live. */
export const expireSocietyLiveGate = () => clearFinishedGate(SAME_SHOW_MS);
