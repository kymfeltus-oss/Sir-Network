# Codex 2 — camera / host phone / video quality

`CODEX_2_CAMERA_HOST=PARTIAL`

## Owned files

- `components/owner/OwnerCameraPublisher.tsx`
- `components/owner/OwnerCameraPageClient.tsx`
- `app/owner/publish/**`
- `app/owner/OwnerCamera.tsx`
- `app/live/players/**`
- `lib/live/direct-camera.ts`
- `lib/live/ice-config.ts`
- `app/api/live/ice-servers/**`
- `app/api/live/signaling/**`
- `app/api/stream/**`
- `scripts/read-camera-diagnostics.mjs`
- This status file: `docs/tonight/codex-2.md`

## Current task

Finish the TikTok-style broadcaster phone surface while preserving the existing WebRTC, ICE queueing, offer matching, signal dedupe, 15-second disconnect grace, and Cloudflare TURN behavior.

## Files changed

- `components/owner/OwnerCameraPublisher.tsx`
- `app/owner/publish/camera/useHostFeed.ts`
- `app/owner/publish/camera/useLocalRecording.ts`
- `app/owner/publish/camera/useSendQuality.ts`
- `docs/tonight/codex-2.md`

Existing TURN, signaling, and viewer-player changes in this shared worktree were preserved.

## Dependencies and integration boundary

- Reads Codex 3's real `GET /api/live/feed` response for host chat, gifts, and viewer count; does not implement feed or gift backend logic.
- Uses Codex 1's existing `/api/owner/broadcast/end` contract and browser-camera status fields.
- No LiveRoom, viewer overlay, guest stage, database, coin/gift backend, or owner control-room integration edits are requested from Codex 2.
- Codex 1 is the sole integrator and must mount Codex 3/4 components in `LiveRoom.tsx`.
- `LOCAL_SERVER_ENVIRONMENT_BLOCKED` is the correct classification for the shared Next dev lock/port timeout; it is not a `CODE_FAILURE`.

## What works

- `/owner/publish/camera` now uses a mobile-first, full-viewport vertical host camera surface.
- Host UI shows truthful camera/on-air state, elapsed time, viewer count, and live chat/gift feed data from `/api/live/feed`.
- Host controls include camera flip using `RTCRtpSender.replaceTrack()`, microphone mute/unmute, and End Broadcast through the existing owner broadcast endpoint.
- `RTCPeerConnection.getStats()` telemetry displays bitrate, FPS, frame size, packet loss, RTT, and connection quality.
- Browser `MediaRecorder` provides local download files only; no upload is performed. Camera flips split the recording into downloadable parts.
- Existing per-viewer sender bitrate caps and Cloudflare TURN flow remain in place.

## Checks

- `git diff --check`: PASS.
- `npx tsc --noEmit`: no errors in Codex 2 files. The repository still has unrelated current errors in Codex 3 monetization files (`app/api/live/gifts/route.ts`, `app/api/live/gifts/summary/route.ts`, `lib/monetization/feed.ts`, and `lib/monetization/gifts.ts`).
- Targeted ESLint could not run because the repository has no ESLint 9 flat-config file.
- Local browser smoke test was blocked by an existing Next dev process holding the shared `.next` lock (PID 42020, port 3000); a second `next dev --port 3291` could not start, and the existing port-3000 requests did not return.

## Remaining

- Manual camera/WebRTC test still needs an authenticated owner session, camera/microphone permission, and a viewer on `/live`.
- Final combined TypeScript check remains blocked until Codex 3 resolves its monetization errors.
- The host feed intentionally remains defensive about the feed response shape; the feed owner should keep `messages`, gift-send events, and `viewerCount` available when possible.

## Exact manual test

1. Start the app with `npx next dev --port 3291` after the existing dev process is stopped by its owner.
2. Sign in with the existing owner account and open `/owner/publish/camera`.
3. Start camera; verify the local vertical preview, `CAMERA READY`, elapsed timer, and viewer count.
4. Start `browser_camera` from the Control Room; verify the host badge changes to `LIVE`.
5. On a second browser/device open `/live`; verify the camera connects and the host viewer count/quality panel update.
6. Send chat or a gift; verify it appears in the host feed without fabricated entries.
7. Test Mute, Flip Camera, Record/Save recording, and End Broadcast. Verify the recording is offered as a local download and the camera track stops.

## Requests for other owners

- Codex 1: preserve the existing `/api/owner/broadcast/end` POST contract and browser-camera status fields consumed by the host screen.
- Codex 3: keep `/api/live/feed` returning real `messages`, gift-send event data, and `viewerCount`; catalog-only gifts are intentionally ignored by the host feed.
