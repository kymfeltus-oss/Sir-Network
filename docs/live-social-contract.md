# SIR Live social contract — Codex 3

This phase adds mountable UI under `components/live-social/**` without changing the production Live player, monetization, WebRTC/TURN, guest/co-host, auth, or database schema.

## Existing backend capabilities used

- Follow creator: `POST /api/social/accounts/{id-or-handle}/follow` with `{ active }`. Private creators return a pending request instead of claiming an active follow.
- Viewer profile cards: `GET /api/social/accounts/{handle}` returns the existing account payload and follow state.
- Share/copy Live: browser `navigator.share()` and clipboard APIs; no fabricated share record is created.
- Pinned comments: `GET /api/live/feed` exposes `chat`/`messages` with `pinned`; owner pin/unpin uses `PATCH /api/owner/chat` with `{ action: "pin", id, pinned }`.
- Comment removal: owner hide/restore uses `PATCH /api/owner/chat` with `{ id, hidden }`.
- Live-chat block: owner block/unblock uses `PATCH /api/owner/chat` with `{ action: "block", id, blocked }`.
- Chat restrictions: owner settings use `PATCH /api/owner/chat` with `{ action: "settings", enabled, readOnly, slowModeSeconds, blockedKeywords }`.
- Audience count/stage state: `GET /api/live/feed` returns `viewerCount`; `GET /api/live/session` returns known host/guest participants and current exposed chat settings.
- Supporter notices: `GET /api/live/feed` returns real `supporters` from existing live gift events.

## Intentionally unsupported in this phase

- Follower-only Live chat is not exposed by the Live chat API.
- Subscriber/member-only Live chat is not exposed by the Live entitlement/API contract.
- Temporary commenter mute is not exposed; the existing owner action is a durable live-chat block, labeled “Mute / block” in the UI so it is not misrepresented.
- Individual viewer identities and per-viewer mute/remove are not exposed by presence; only a truthful count is available.
- Per-user moderator badges are not returned in live chat messages/session participants. The UI does not infer or fabricate them.
- Live-start notifications to followers are not wired into an existing notification trigger. Existing follow notices remain handled by the social follow endpoint.
- Host spotlight state is not exposed by the current Live API. The UI shows supporter notices only when real supporter data is returned.
- The owner API currently enforces blocked words but does not return the current blocked-word list in its GET contract. The moderation UI will not overwrite or pretend to display that hidden state.

## Mount request

The viewer room (`app/live/overlay/LiveOverlay.tsx`) mounts these pieces directly over the full-screen stage: `LiveShareButton` (`variant="rail"`) in the action rail, `LiveProfileCard` in the creator and viewer profile sheets (the creator sheet shares the badge's `useLiveProfile` state, so Follow stays in step), and, for the owner, `LiveModerationPanel` in the Moderate sheet. Chat, the pinned comment, top supporter and viewer count come from the room's one `/api/live/feed` poll; there is no separate audience panel or second feed poll.

## Mobile behavior

The suite collapses to one column, keeps controls at touch-safe sizes, uses a bottom-sheet profile card, and keeps moderation actions in a three-column mobile action row. Unsupported capabilities remain visibly disabled with an explanation.
