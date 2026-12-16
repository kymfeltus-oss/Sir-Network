# SIR Live external distribution

## Provider contract

The owner-only Restream surface reads the authenticated channel list from Restream, shows actual YouTube/TikTok channels only when the provider returns them, and leaves unsupported eligibility decisions to Restream. It uses the provider's channel metadata endpoint for titles and its streaming-updates WebSocket for best-effort per-destination delivery state.

Routes:

- `GET /api/owner/restream` — provider health, connected destinations, metadata, and delivery state.
- `GET /api/owner/restream/health` — lightweight provider health check.
- `PATCH /api/owner/restream` with `{ channelId, active }` — enable or disable one provider destination.
- `PATCH /api/owner/restream/metadata` with `{ channelId, title, description? }` — update one destination title.

Provider failures are isolated to this owner panel. No Restream request is on the SIR Live playback or broadcast lifecycle path, so a Restream timeout, authorization failure, or destination delivery failure does not stop the SIR broadcast.

## Truthful TikTok states

The UI shows `connected` only when a returned Restream channel matches TikTok. Otherwise it reports `not connected`, `authorization required`, `not configured`, or `unavailable` based on the provider health response. It does not infer TikTok eligibility or approval and does not fabricate a stream key.

## Secrets

Restream access and refresh tokens remain server-side. They are used only in server fetch/WebSocket calls and are never returned in JSON, written to client components, or logged.

## Source references

- Restream channel listing: https://developers.restream.io/channels/channels
- Restream channel metadata: https://developers.restream.io/private-api/channel-meta-update
- Restream streaming updates: https://developers.restream.io/private-api/streaming-updates
