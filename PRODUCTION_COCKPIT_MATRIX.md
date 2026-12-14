# SIR. NETWORK Admin Production Cockpit Wiring Matrix

| Module / Button | JS | FastAPI & SQLite | Live result |
|---|---|---|---|
| Camera / microphone selectors and local preview | public/production-cockpit.js enumerates devices and uses getUserMedia | Browser-only preview; device state stays local | Real camera and microphone preview without exposing ingest credentials |
| Preflight | data-cockpit-action="preflight" | GET /api/owner/stream-check and POST /api/owner/broadcast/preflight; allowlisted, non-private, redirect-blocked HLS probe | Primary/backup reachability, segment health, ingest configuration and schedule validity |
| Go Live | data-cockpit-action="go-live" | POST /api/owner/broadcast/go-live; revisioned starting to publishing, playback_starting to on_air only after HLS segments | Society Live reports ON AIR; broadcast session opens |
| End Broadcast | data-cockpit-action="end" | POST /api/owner/broadcast/end; closes broadcast_sessions.analytics_closed and resets statuses | Society Live returns to STANDBY |
| Primary / backup feed switch | data-cockpit-feed buttons | POST /api/owner/broadcast/switch-feed; server validates the selected feed and increments revision atomically | Active source and health indicator update |
| Stream status and telemetry | SSE subscription plus three-second revision polling | GET /api/owner/broadcast and GET /api/realtime/broadcast | Publish/playback state, active source, viewers, segment health and revision stay current |
| Graphics and lower third | Graphics form and overlay preview | PATCH /api/owner/broadcast/graphics and PUT/PATCH /api/overlay/state; JSON persisted in broadcast_states.graphics_json | public/overlay.html renders current lower third, slate and ticker |
| Countdown | Countdown form | PATCH /api/owner/broadcast/countdown; persisted end time and label | Cockpit and overlay show remaining seconds |
| Audio and advanced controls | Audio/production selectors | PATCH /api/owner/broadcast/audio, PATCH /api/owner/broadcast/production, GET /api/owner/audio/mix-state | Mic/program state, latency, relay and target persist safely |
| Live chat control | Admin chat panel and Society Live chat client | GET/POST /api/live/chat; GET/PATCH /api/admin/broadcast/chat; moderation and clear endpoints; live_chat_messages/live_chat_settings tables | Admins can open, disable, read-only, slow, hide, pin, unhide and clear broadcast chat |
| Viewer authorization | Existing Society Live path | can_view_broadcast(conn,user_id,broadcast_id) checks owner/admin, society match, tier rank and non-expired entitlement | Gated playback cannot be opened with an expired or cross-society entitlement |

The Production Cockpit is administrator-only. Secrets are read only from server environment variables (MUX_RTMP_URL, MUX_STREAM_KEY, MUX_LIVE_STREAM_ID, MUX_PLAYBACK_ID, SIR_APP_BASE_URL); no client response or browser module returns the stream key or Mux/vMix credentials.
