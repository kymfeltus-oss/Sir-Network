# Codex 1 — Live platform status

## Current state

Implementation is in progress. This window owns the live session lifecycle, viewer presence, chat/reactions/events, guest and Restream backends, database additions, and final Live page integration.

The shared worktree already contained live-platform changes before this window started. Those changes are being preserved and validated; no files owned by Codex 2, Codex 3, or Codex 4 are being edited.

## Owned files

- Live page: `app/live/LiveRoom.tsx`, `app/live/LiveRoom.module.css`, `app/live/page.tsx`, and direct files under `app/live/` except the Codex 2 player folder and Codex 4 guest UI.
- Database: `lib/db.ts`, `db/**`, `scripts/migrate-postgres.mjs`.
- Platform backend: `lib/live/**` except `direct-camera.ts` and `ice-config.ts`.
- Live APIs: `app/api/live/session/**`, `events/**`, `guest/**`, `reactions/**`, `chat/**`, `presence/**`, `production/**`, and `spotlight/**`.
- Owner APIs/helpers: `app/api/owner/live/**`, `owner/chat/**`, `owner/broadcast/**`, `owner/publisher/**`, `owner/restream/**`, and `lib/owner/restream.ts`.
- Integration/docs: `docs/live-platform-contract.md` and this status file.

## Completed in this pass

- Added viewer heartbeat consumption to `/live` with a per-tab UUID, 20-second refresh, pagehide cleanup, and visible live viewer count.
- Ensured viewer counts initialize the database and exclude stale heartbeats.
- Added `GET /api/live/reactions` for polling recent reactions.
- Added viewer count to `GET /api/live/session`.
- Namespaced reaction idempotency keys by live session.
- Prevented concurrent active live-session creation and tightened guest state transitions.
- Mirrored the live-platform tables into `db/schema.live.postgres.sql` and documented the new contracts.
- Mounted Codex 4's `GuestStage` in `LiveRoom.tsx`; the host player and admitted guest channel use real persisted participant state.
- Mounted Codex 3's no-props `LiveOverlay` inside both active host player variants, above the frame artwork; removed the duplicate standalone chat poller from `LiveRoom.tsx`.
- Ensured clearing a live browser-camera publisher also closes its persisted live session.
- Added a PostgreSQL transaction-scoped advisory lock around active-session creation; SQLite keeps its serialized transaction path.

## Dependencies and integration requests

- Codex 2: preserve `/api/owner/broadcast/end` and browser-camera state fields; acknowledged from `codex-2.md`.
- Codex 3: deliver `app/live/overlay/LiveOverlay.tsx` with no required props and z-index 3+; keep `/api/live/feed` returning real `messages`, gift events, and `viewerCount`.
- Codex 4: deliver `app/live/GuestStage.tsx` and report its props/API; mount it after delivery without duplicating guest logic.
- `LiveOverlay` and `GuestStage` are integrated. Guest media still depends on the Codex 4 guest publisher completing its WebRTC signaling path.

## Remaining

- Verify the integrated overlay/guest stage on a live local session when the shared dev server is available.
- Complete local route smoke testing and final TypeScript/diff checks after the other three windows finish.

## Guest/co-host media pass

- Added `app/live/guest/GuestPublisher.tsx`: admitted guests get a unique publisher identity, per-viewer offer IDs, isolated media-channel signaling, queued ICE, existing `loadIceServers()`/TURN helpers, 15-second disconnect grace, and peer cleanup.
- Updated `app/live/guest/GuestJoinClient.tsx` to start the publisher only after admission, propagate owner mute events to the local audio track, clean up on remove/end/pagehide, and preserve the local preview.
- Updated `app/api/live/ice-servers/route.ts` so an active live session can use the existing TURN configuration for guest WebRTC, including external-HLS host broadcasts.
- Host `LiveRoom`, `DirectCameraViewer`, `HlsViewer`, host signaling, gifts, chat, auth, and Restream were not redesigned or changed for this pass.

`GUEST_COHOST_MEDIA=BLOCKED`

Static implementation is complete and typechecks. Runtime host/guest/viewer verification is blocked by the existing shared Next dev lock (PID 42020 on port 3000; port 3291 cannot start), not by a confirmed code failure.

## Requests for other owners

- Codex 3: deliver `app/live/overlay/LiveOverlay.tsx` with no required props and z-index 3+ so Codex 1 can mount it inside the active player.
- Codex 4: deliver `app/live/GuestStage.tsx` and report the props/API it expects so Codex 1 can mount it without duplicating guest logic.

## Tests so far

- `npx tsc --noEmit`: PASS after the shared Codex 3 fixes and final player integration.
- `git diff --check`: PASS (only normal LF/CRLF warnings).
- Local server: `LOCAL_SERVER_ENVIRONMENT_BLOCKED`, not `CODE_FAILURE`: port 3291 could not start because PID 42020 already owns the shared Next dev lock/port 3000; requests to that existing server timed out. No repository failure was inferred from this.

## Exact next test steps

1. Stop the existing dev server through its owner, then run `npm run dev -- --port 3291`.
2. Request `/live`, `/api/live/session`, `/api/live/presence`, and `/api/live/reactions`.
3. With an authenticated owner, start a browser-camera broadcast; open a second `/live` tab and confirm the viewer count increments, then close it and confirm the next heartbeat removes it.
4. Run `npx tsc --noEmit` and `git diff --check` after Codex 3/4 status files are ready.

## Final report

`CODEX_1_LIVE_PLATFORM=PARTIAL`

Final integration preserves `DirectCameraViewer`/`HlsViewer`, WebRTC reconnect logic, Cloudflare TURN, viewer heartbeat, the existing End Broadcast POST path, and the overlay's z-index 3 layer above frame artwork. The partial classification is only for the blocked browser smoke test and the still-pending guest publisher media path.

## Tonight host-only launch validation override

- Current task: validate and, only if required, make the smallest host-to-viewer fix for SIR Live v1; guest/co-host is post-launch and frozen exactly as-is.
- Current runtime: existing SIR Next server on port 3000 is usable; PID 42020 is absent and was not stopped. This is not a local-server environment blocker.
- Host/viewer result so far: real host WebRTC answer, ICE, remote audio/video tracks, video playback, and `Camera feed connected` have been observed in the viewer.
- Concrete issue under review: the viewer metadata line says `ready · source offline` even while browser-camera WebRTC is connected. Browser-camera go-live intentionally stores `active_source: offline`, so this is a host-only status-label mismatch, not evidence that the media source is offline.
- Guest work: no guest implementation or guest testing is part of tonight's scope; `app/live/guest/**`, `app/live/GuestStage.tsx`, guest APIs/auth/signaling/invite flow remain untouched.
- Dependencies: preserve Codex 2's host publisher/WebRTC/TURN files and existing End Broadcast path; preserve Codex 3's overlay; no new mount requests tonight.
- Additional files changed by this validation: `app/live/LiveRoom.tsx` (browser-camera source label only) and this status file.

## Tonight host-only validation result

`SIR_SINGLE_HOST_LIVE=PASS`

- Existing server used: SIR Next dev server on port 3000; PID 42020 was absent and no unrelated process was stopped.
- Host WebRTC diagnostics: publisher-online, viewer-ready, offer created/received, answer applied, ICE both ways, remote audio/video tracks, stream attachment, playback, and relay candidates all observed.
- Viewer held `Camera feed connected.` for more than 30 seconds with no media loss.
- End Broadcast returned the owner to `CAMERA READY`, cleared the publisher channel and live state, ended the live session, and returned the viewer to offline standby.
- `npx tsc --noEmit`: PASS.
- `git diff --check`: PASS.
- Guest/co-host implementation and testing: frozen; no guest files or guest behavior changed.

## Codex 1 full-screen Live experience

- Worktree: `C:\Users\kymfe\.codex\worktrees\codex-1-live-experience\SIR_Network_Application`
- Branch: `codex/codex-1-live-experience`
- Baseline: `406b89b2f7ce52925f2fd98729bf5e4768b6b7be`
- Current task: replace the `/live` split-page presentation with a full-viewport overlay experience while preserving existing media components and signaling.
- Files changed: `app/live/LiveRoom.tsx`, `app/live/LiveRoom.module.css`.
- Existing player files, guest/co-host files, overlay internals, WebRTC, TURN, session reconciliation, and End Broadcast behavior are untouched.
- Dependencies: Codex 2 player/media contract; Codex 3 no-props `LiveOverlay`; Codex 4 `GuestStage` contract. No new integration requests.
- Validation: `npx tsc --noEmit` PASS; `git diff --check` PASS; `npm run build` PASS.
- Local runtime/browser smoke: not started; the prior shared Next-server/automation restriction remains respected.
