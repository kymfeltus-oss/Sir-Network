# Live / Production Hub transplant matrix

Source audit: standalone-live-stream `9b89ff5be9907aaefa7d06e17e9fe29ff102d6e9`.
Target baseline: SIR `e5ac0288792988de2a93dc626b4b6f864531ed93`.

| Standalone capability | SIR target boundary | Decision |
| --- | --- | --- |
| `components/AttendeeStreamPlayer.tsx`, `LiveStreamPlayer.tsx` | `app/live/LiveRoom.tsx` | Adapted to SIR status/manifest contracts and `hls.js`; no sample playback. |
| `app/api/stream/status`, `manifest`, `direct-camera` | `app/api/stream/*` | Rebuilt on SIR database state; offline/unavailable is explicit. |
| `app/api/owner/broadcast/*` | `app/api/owner/broadcast/*` | Adapted to SIR `sir_session` and admin/owner/producer roles. |
| `components/owner/OwnerCameraPublisher.tsx` | `app/owner/OwnerCamera.tsx` | Adapted to SIR signaling persistence; real device/WebRTC lifecycle only. |
| `lib/owner/load-owner-state.ts` and provider data store | `lib/live/state.ts` | Replaced provider-specific persistence with the SIR database. |
| `lib/owner/broadcast-mutations.ts` | `lib/live/broadcast.ts` | Real HLS/vMix checks and persisted lifecycle transitions; no forced success. |
| graphics/countdown routes and controls | `lib/live/production.ts`, `app/owner/{graphics,countdown}` | Persisted SIR state with owner authorization. |
| standalone Supabase login/session | none | Excluded; SIR `sir_session` remains authoritative. |
| local owner bypass / local access bypass | none | Excluded from production-intended runtime. |
| development manifest fallback / sample HLS | none | Excluded; no URL is returned unless persisted/configured and valid. |
| standalone shell/layout | SIR shell + `/live` and `/owner/*` routes | Excluded as a second application shell; SIR navigation/auth remain authoritative. |

## Runtime boundary

`LIVE_PRODUCTION_SIMULATION_MODE=ABSENT` for the integrated module. Provider configuration is represented by real HLS/vMix/provider state. Missing configuration produces offline, unavailable, or controlled-action failure responses. No route returns a fabricated live, camera, chat, or broadcast success. The legacy hash-based Live/Production handlers are guarded/disabled by the integrated entry marker; the `/live` and `/owner/*` surfaces are the authoritative implementation.

The normal SIR checkout and `C:\Dev\standalone-live-stream` remain untouched. This matrix and the implementation are confined to the isolated transplant worktree.
