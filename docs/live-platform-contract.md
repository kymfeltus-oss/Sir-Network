# SIR LIVE platform contract

This contract is the backend handoff for the TikTok-LIVE-style experience. The existing Go Live controls remain the source of truth; the session layer observes and extends that lifecycle.

## Session lifecycle

- `POST`/existing owner Go Live flow creates a `live_sessions` row in `starting`, then transitions it to `live` after the existing preflight and state update succeed.
- Existing End Broadcast transitions the session to `ended` and marks active participants as `left`.
- `GET /api/live/session` returns the public session snapshot, participant presence, chat settings without blocked keywords, the current non-stale viewer count, and the guest-media readiness contract.
- `GET /api/live/events?after=<timestamp>&sessionId=<id>` returns the bounded event cursor for polling clients.

## Viewer presence

- `POST /api/live/presence` accepts `{ viewerId, leaving? }`, where `viewerId` is a per-tab UUID. The page sends a heartbeat every 20 seconds and the server counts only heartbeats newer than the 50-second expiry window.
- `GET /api/live/presence` returns the current active-session count. Counts are display telemetry, not an authorization boundary.

## Chat

- Existing `GET/POST /api/live/chat` remains the public chat API.
- Messages are now scoped to the active session and emit `live.chat.message` events.
- `PATCH /api/owner/chat` continues to accept `{ id, hidden }` for moderation.
- The same endpoint accepts `{ action: "settings", enabled, readOnly, slowModeSeconds, blockedKeywords }` for host controls.
- Settings are enforced server-side for disabled chat, read-only mode, slow mode, and blocked keywords.

## Guests

- `POST /api/owner/live/guests` creates a short-lived invite token for the active host session.
- An invite is single-use: it belongs to the first account that requests with it, and any other account gets 409. That account can come back with it until the host removes them from the stage, which revokes it. The rules for asking apply to invites too: an account blocked from chat gets 403, someone just declined or removed waits 2 minutes (429), and a full line answers 409. A refusal does not use up the link. A guest who left by themselves can come straight back.
- The details of session events go to the host's page only. Everyone else gets the event types, with `muted` and `reason` for the guest page.
- `GET /api/live/guest?token=...` previews an invite.
- Authenticated guests call `POST /api/live/guest` with `{ action: "request", token }`.
- Hosts call `PATCH /api/owner/live/guests/:participantId` with `{ action: "admit" | "remove" | "mute", muted? }`.
- Guests call `POST /api/live/guest` with `{ action: "connected" | "leave", participantId, clientId }`.
- Up to four guests (`MAX_LIVE_GUESTS`) are on stage at once; waiting requests take no spot, and `admit` answers 409 when the stage is full.
- Viewers ask without an invite through `POST /api/live/join` with `{ action: "ask" | "cancel" }`; `GET /api/live/join` reads their own request and its place in line. The host turns this on or off with `PUT /api/owner/live/join-requests` `{ open }`.
- Someone admitted who is not on stage within 90 seconds loses the spot. After a decline or removal a viewer can ask again in 2 minutes.
- The guest page checks in by polling `GET /api/live/guest`; a guest silent for 90 seconds is marked `left` and the spot is freed.

Guest admission is real and persisted. The first implementation uses one separate direct WebRTC channel per admitted guest, so viewers can subscribe to the guest alongside the existing host feed. Every guest response exposes:

```json
{
  "guestMedia": { "ready": true, "architecture": "direct_p2p", "maxGuests": 4, "blocker": null }
}
```

The UI should render the guest tile only after the guest participant is `admitted` or `connected` and the direct WebRTC peer reports a real remote track. An SFU/mixer is the next scale-up when more guests or server-side composition are needed.

## Reactions

- Authenticated viewers call `POST /api/live/reactions` with `{ reaction, clientRequestId }`.
- Clients can poll `GET /api/live/reactions?sessionId=<id>&sinceMs=<epoch-ms>` for recent reactions.
- Supported reactions are `like`, `heart`, `fire`, `clap`, and `wow`.
- Duplicate client request IDs are idempotent and emit `live.reaction.created` only once.

## Restream

- Owner-only `GET /api/owner/restream` lists actual connected Restream destinations.
- Owner-only `PATCH /api/owner/restream` accepts `{ channelId, active }` to switch a connected destination on or off.
- When no server-side Restream token is configured, the route returns `configured: false` and a truthful connection message; it never invents provider state.

## Ownership boundaries

The backend/platform side owns `app/api/live/**`, `app/api/owner/live/**`, `lib/live/**`, and `db/**`. The experience/UI side can consume these contracts without changing the existing broadcast state or signaling process.
