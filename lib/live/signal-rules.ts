import { DIAGNOSTICS_TARGET } from "@/lib/live/direct-camera";

/** Decided by the server from the account and its camera session, never from what the request says about itself. */
export type SignalRole = "publisher" | "viewer";

/* Where viewers' signals are stored. Only a verified publisher reads these addresses, and no client may use a name that
   starts with "@", so a viewer cannot reach the publisher's inbox by guessing or copying the publisher's id. */
const PUBLISHER_INBOX = "@publisher";
export const publisherInboxes = (publisherId: string) => [PUBLISHER_INBOX, `${PUBLISHER_INBOX}:${publisherId}`];

/** The name in an inbox address, as the client sent it. */
export function clientTargetId(stored: string | null) {
  if (stored === null || stored === PUBLISHER_INBOX) return null;
  return stored.startsWith(`${PUBLISHER_INBOX}:`) ? stored.slice(PUBLISHER_INBOX.length + 1) : stored;
}

/** Names with a meaning of their own. "publisher" is what old viewer pages called the camera page: no viewer may use it. */
export function isReservedSignalId(id: string, role: SignalRole) {
  return id.startsWith("@") || id === DIAGNOSTICS_TARGET || (role === "viewer" && id === "publisher");
}

const ALLOWED: Record<SignalRole, readonly string[]> = {
  publisher: ["publisher-online", "publisher-offline", "offer", "ice", "diag"],
  viewer: ["viewer-ready", "answer", "ice", "diag"],
};

type Refusal = { ok: false; status: 400 | 403; error: string };
type Accepted = { ok: true; targetId: string | null; payload: Record<string, unknown> };

/**
 * Checks one signal against what its sender's role may say, and to whom. The ids inside the payload are what the pages
 * act on, so each must match the sender or the recipient; one left out is filled in.
 */
export function checkSignal(role: SignalRole, senderId: string, targetId: string | null, payload: Record<string, unknown>): Accepted | Refusal {
  const type = String(payload.type ?? "");
  if (![...ALLOWED.publisher, ...ALLOWED.viewer].includes(type)) return { ok: false, status: 400, error: "Invalid camera signal." };
  if (!ALLOWED[role].includes(type)) return { ok: false, status: 403, error: "This camera signal is not allowed." };
  if ((type === "diag") !== (targetId === DIAGNOSTICS_TARGET)) return { ok: false, status: 400, error: "Invalid camera signal." };
  if (type === "diag") return { ok: true, targetId, payload };
  if (role === "publisher" && (type === "offer" || type === "ice") && (!targetId || isReservedSignalId(targetId, "viewer"))) return { ok: false, status: 400, error: "targetId is required." };

  const ids: Record<string, string | null> =
    type === "ice" ? { senderId, targetId }
      : type === "viewer-ready" ? { viewerId: senderId }
        : type === "answer" ? { viewerId: senderId, publisherId: targetId }
          : type === "offer" ? { viewerId: targetId, publisherId: senderId }
            : { publisherId: senderId };
  const checked = { ...payload };
  for (const [name, id] of Object.entries(ids)) {
    if (checked[name] === undefined || checked[name] === null) { if (id) checked[name] = id; }
    else if (checked[name] !== id) return { ok: false, status: 403, error: "This camera signal names someone else." };
  }
  if (role === "viewer") return { ok: true, targetId: type === "viewer-ready" || !targetId ? PUBLISHER_INBOX : `${PUBLISHER_INBOX}:${targetId}`, payload: checked };
  // Online and offline are for every viewer.
  return { ok: true, targetId: type === "offer" || type === "ice" ? targetId : null, payload: checked };
}
