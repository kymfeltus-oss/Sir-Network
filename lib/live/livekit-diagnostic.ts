import { randomBytes } from "node:crypto";
import { dbGet, dbRun, ensureDatabaseSchema } from "@/lib/db";
import type { DiagnosticCheckId, DiagnosticStatus, LiveKitDiagnostic } from "@/lib/live/diagnostic-types";
import { config } from "@/lib/live/relay";
import { openSecret, sealSecret, secretBoxReady } from "@/lib/live/secret-box";

/* Asks LiveKit once for its list of active streams, which starts nothing and uses no minutes, and works out from the
   answer whether the address, the key and the permission are right. LiveKit's own words are never passed on or logged. */

const REQUEST_SECONDS = 8;
const VERIFIED_ACTION = "stream_destination.livekit_verified";
const TEST_PURPOSE = "livekit-diagnostic";

type Result = { status: DiagnosticStatus; detail: string };
type LiveKitResult = { server: Result; auth: Result; egress: Result; activeEgress: number | null };

const connected = (detail: string): Result => ({ status: "connected", detail });
const failed = (detail: string): Result => ({ status: "failed", detail });
const unverified = (detail: string): Result => ({ status: "unverified", detail });

/** Locks and opens a throwaway value, so the setting is known to work and not only to be there. */
function encryptionResult(): Result {
  if (!secretBoxReady()) return failed("STREAM_KEY_ENCRYPTION_KEY is missing or is not 32 bytes of base64.");
  try {
    const probe = randomBytes(16).toString("hex");
    if (openSecret(sealSecret(probe, TEST_PURPOSE), TEST_PURPOSE) === probe) return connected("Stream keys can be encrypted and read back.");
  } catch { /* reported below */ }
  return failed("A test value could not be encrypted and read back.");
}

const notReached = (server: Result): LiveKitResult => ({ server, auth: unverified("Not checked: LiveKit was not reached."), egress: unverified("Not checked: LiveKit was not reached."), activeEgress: null });

function failureResult(error: unknown): LiveKitResult {
  const { name, status, code } = (typeof error === "object" && error !== null ? error : {}) as { name?: unknown; status?: unknown; code?: unknown };
  if (typeof status !== "number") {
    if (name === "TimeoutError") return notReached(failed(`LiveKit did not answer within ${REQUEST_SECONDS} seconds.`));
    return notReached(failed("LiveKit could not be reached. Check LIVEKIT_URL."));
  }
  const server = connected("LiveKit answered.");
  if (status === 401 || status === 403) {
    // LiveKit turns away a wrong key or secret in plain text, before the request is looked at. A refusal with a code comes
    // from the request itself, so the key was accepted.
    if (typeof code !== "string") return { server, auth: failed("LiveKit did not accept the API key and secret."), egress: unverified("Not checked: the API key was not accepted."), activeEgress: null };
    return { server, auth: connected("LiveKit accepted the API key and secret."), egress: failed("This API key may not list streams."), activeEgress: null };
  }
  if (status === 429) return { server, auth: unverified("LiveKit is limiting requests. Test again later."), egress: unverified("LiveKit is limiting requests. Test again later."), activeEgress: null };
  if (status >= 500) return notReached(failed("LiveKit answered with a server error. Test again later."));
  return notReached(failed("The address answered, but not as a LiveKit server should. Check LIVEKIT_URL."));
}

async function askLiveKit(): Promise<LiveKitResult> {
  const settings = config();
  if (!settings) return notReached(failed("LIVEKIT_URL, LIVEKIT_API_KEY or LIVEKIT_API_SECRET is missing or not usable."));
  try {
    const { EgressClient } = await import("livekit-server-sdk");
    // Without `failover: false` the SDK sends a failed request again, to other regions.
    const egress = new EgressClient(settings.api, settings.key, settings.secret, { requestTimeout: REQUEST_SECONDS, failover: false });
    const active = await egress.listEgress({ active: true });
    return { server: connected("LiveKit answered."), auth: connected("LiveKit accepted the API key and secret."), egress: connected("This API key may list streams."), activeEgress: active.length };
  } catch (error) {
    return failureResult(error);
  }
}

async function lastVerifiedAt(): Promise<number | null> {
  const row = await dbGet<{ created: number | string }>("SELECT created FROM audit WHERE action=? ORDER BY id DESC LIMIT 1", [VERIFIED_ACTION]);
  return row ? Number(row.created) * 1000 : null;
}

const listed = (results: Record<DiagnosticCheckId, Result>): LiveKitDiagnostic["checks"] =>
  (["server", "auth", "egress", "encryption"] as const).map((id) => ({ id, ...results[id] }));

/** What is known without contacting LiveKit. */
export async function readDiagnostic(): Promise<LiveKitDiagnostic> {
  await ensureDatabaseSchema();
  const untested = unverified("Not tested yet.");
  return { checks: listed({ server: untested, auth: untested, egress: untested, encryption: encryptionResult() }), activeEgress: null, lastVerifiedAt: await lastVerifiedAt() };
}

/** One test, on request only. A full pass is kept in the audit log, which is where the last successful time comes from. */
export async function runDiagnostic(actorId: number): Promise<LiveKitDiagnostic> {
  await ensureDatabaseSchema();
  const { activeEgress, ...livekit } = await askLiveKit();
  const checks = listed({ ...livekit, encryption: encryptionResult() });
  if (checks.every((check) => check.status === "connected")) {
    await dbRun("INSERT INTO audit(actor,action,object_id,created) VALUES(?,?,?,?)", [actorId, VERIFIED_ACTION, null, Math.floor(Date.now() / 1000)]);
  }
  return { checks, activeEgress, lastVerifiedAt: await lastVerifiedAt() };
}
