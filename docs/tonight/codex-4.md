# Codex 4 — Restream distribution and owner controls status

`CODEX4_RESTREAM_DISTRIBUTION=PASS`

`CODEX_4_OWNER_CONTROLS=PARTIAL`

## Owned files

- `app/api/owner/restream/**`
- `lib/owner/restream.ts`
- `components/owner/OwnerLiveOperations.tsx`
- `components/owner/ProductionCockpitClient.tsx`
- `app/owner/cockpit/page.tsx`
- `app/owner/control/page.tsx`
- `app/live/GuestStage.tsx`
- `app/live/GuestStage.module.css`
- `app/live/guest/page.tsx`
- `app/live/guest/GuestJoinClient.tsx`
- `docs/restream-distribution.md`
- `docs/tonight/codex-4.md`

## Restream distribution

The owner-facing SIR Live external distribution work provides truthful YouTube and TikTok states, provider health, destination toggles, destination metadata, delivery state, and failure isolation.

- Updated channel listing to Restream's current `/v2/user/channels` response shape while retaining compatibility with array-shaped responses.
- Added per-channel metadata reads/writes through `/v2/user/channel-meta/{channelId}`.
- Added `GET /api/owner/restream/health` and `PATCH /api/owner/restream/metadata`.
- Expanded `GET /api/owner/restream` to return provider health, metadata, and per-destination delivery state.
- Added a server-side, time-bounded streaming-updates probe. It reports only provider messages; no live status is invented when Restream does not report one.
- Added title editing, health cards, YouTube/TikTok provider-state cards, enable/disable controls, delivery status, and failure-isolated error messaging to the owner UI.
- Removed the old visible cockpit claim that Restream was always connected and routed owners to the provider-backed health panel.

## Owner controls and guest stage

- Owner-only operations surface is mounted in both Cockpit and Control.
- Guest invite creation, private URL copy, request polling, admit, reject/remove, mute, and unmute use Codex 1 APIs.
- Chat moderation reads persisted messages and supports hide/restore, block/unblock, read-only mode, slow mode, and blocked-word updates.
- Restream destinations are read from the real provider API. Unconfigured Restream is shown as `not configured`; no provider state is faked.
- `/live/guest?token=...` validates the invite, previews local camera/microphone, submits a real guest request, polls live events for admission/removal, and exposes waiting/admitted/ended states.
- `GuestStage` supports host-only and host-plus-one-guest layouts, collapses safely when the guest leaves, and switches to a vertical layout on mobile.

## Dependencies and remaining integration notes

- No provider credentials are stored in client code or `.env` files in this worktree.
- SIR broadcast lifecycle remains independent of owner-only Restream calls.
- The live-room merge retains the guest-stage mount, the live social panel, and the Streamer POV mode.
- `LiveMonetizationPanel.tsx` was not present when this pass ran, so it was not imported or duplicated.
- Live YouTube/TikTok provider smoke testing remains blocked until Restream credentials are supplied in the target environment.

## Current Social UI pass

- The Social page's pill-style module strip was moved into the rightmost three-line menu.
- The shared header now orders search, wallet, account, then the three-line menu at the far right. Social passes its module list into a native disclosure menu with the active module marked; no provider or production credentials are involved.
- No files were overwritten or deleted by that Social UI pass. Existing unrelated dirty files remain untouched.

## Validation history

- Restream distribution: `CODEX4_RESTREAM_DISTRIBUTION=PASS` pending live credentials/provider smoke test.
- Owner controls: `CODEX_4_OWNER_CONTROLS=PARTIAL`; guest media and provider smoke tests require the configured target environment.
- Targeted ESLint was blocked because this repository has no ESLint 9 flat config (`eslint.config.js`, `eslint.config.mjs`, or `eslint.config.cjs`).
