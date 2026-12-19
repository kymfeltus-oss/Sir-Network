# Codex 3 — coins, gifts, live engagement overlay

`CODEX_3_MONETIZATION=PARTIAL`

Last coordination checkpoint: 2026-12-15. Only this status file is being updated for coordination.

## Current task

Own the monetization surface end to end: authenticated integer coin wallets, Stripe checkout/webhook handling, gift catalog and atomic/idempotent gift sends, live gift feed, viewer overlay, and owner earnings panel. Keep all financial operations truthful when Stripe is not configured and support both SQLite and PostgreSQL.

## Owned files

- `lib/monetization/**`
- `app/api/coins/**`
- `app/api/wallet/**`
- `app/wallet/**`
- `app/api/gifts/**`
- `app/api/live/gifts/**`
- `app/api/live/feed/**`
- `public/gifts/**`
- `app/live/overlay/**`
- `components/owner/LiveMonetizationPanel.tsx`
- This status file: `docs/tonight/codex-3.md`

The root-level `app/live/useLiveFeed.ts` and `app/live/GiftAnimationLayer.tsx` were already present in the shared worktree; this pass leaves them untouched and builds the integration under the explicitly owned `app/live/overlay/**` folder.

## Files touched by Codex 3 this pass

- `lib/monetization/broadcasts.ts` — session-specific idempotent monetization broadcast identity, millisecond timestamps, and close behavior.
- `lib/monetization/gifts.ts` — unified catalog usage, atomic/idempotent gift debit and earnings ledger, gift event queries, supporter totals, and earnings summary exports.
- `lib/monetization/feed.ts` — unified chat/gifts/reactions/supporters/viewer feed using Codex 1's presence and reaction helpers.
- `app/api/live/feed/route.ts` — backward-compatible unified feed response (`messages`, gift events, `viewerCount`, reactions, supporters).
- `app/api/live/gifts/summary/route.ts` — passes the authenticated owner id to the earnings summary.
- `app/live/overlay/useLiveFeed.ts` — defensive client feed normalizer and polling hook.
- `app/live/overlay/LiveOverlay.module.css` — mobile-safe overlay, tray, modal, and animation styles; z-index 3.
- `app/live/overlay/GiftAnimationLayer.tsx` — gift bursts, trails, combo labels, and reaction hearts.
- `app/live/overlay/LiveOverlay.tsx` — no-props live chat composer, reactions, gift tray, combo sends, supporter callout, and Get Coins modal.
- `components/owner/LiveMonetizationPanel.tsx` and `components/owner/LiveMonetizationPanel.module.css` — owner earnings summary and top-gift panel.

Existing Codex 3-owned wallet, Stripe, catalog, API, page, and asset files were audited as the starting baseline.

## Dependencies on other windows

- Codex 1 owns the database schema and live platform. This work reads, but does not modify, `countLiveViewers()` and `recentLiveReactions()` from Codex 1. Do not remove those contracts.
- Codex 1 owns `app/live/LiveRoom.tsx` and is the sole integrator; its latest status reports the overlay mounted in both active player variants.
- Codex 2 reads `/api/live/feed`; keep real `messages`, gift-send events, and `viewerCount` fields available.
- Codex 4 will mount `LiveMonetizationPanel` in the owner cockpit/control surfaces.

## What currently works

- Coin checkout remains truthful: it requires `COINS_ENABLED` plus an `sk_live_` Stripe secret and otherwise reports payments-not-configured behavior through the existing API/error path.
- Wallets use integer balances and append-only ledger entries; gift sends debit atomically, reject negative balances, and use per-user idempotency keys.
- Gift events now use the same session-specific broadcast row as checkout/feed attribution.
- `/api/live/feed` returns real chat, gift events, reactions, supporters, totals, and Codex 1's live viewer count while retaining `messages`, `giftEvents`, `recentGifts`, and `viewerCount` compatibility fields.
- Client feed polling, animation layer, primary `LiveOverlay.tsx`, Get Coins modal, and owner earnings panel are in place.

## Mount/integration request to Codex 1

Mount the default export from `app/live/overlay/LiveOverlay.tsx` inside the active player/video area with no required props. The overlay must remain above frame artwork at z-index 3 or higher. It owns its own polling and controls; do not duplicate gift/chat/reaction UI in `LiveRoom.tsx`.

## Current checks

- `npx tsc --noEmit`: PASS after the Codex 3 fixes and overlay/panel additions.
- `git diff --check`: PASS; only existing LF/CRLF normalization warnings were reported.
- Local dev-server testing is currently classified as `LOCAL_SERVER_ENVIRONMENT_BLOCKED` because the shared Next dev lock/port was already held; that is not being treated as `CODE_FAILURE`.

## Blockers

- Manual browser smoke testing is blocked by the shared Next dev lock/port condition, not by a confirmed code failure.
- Stripe checkout remains intentionally unavailable until the user configures a real `sk_live_` secret and webhook signing secret; no test credentials or fake checkout will be introduced.

## Exact next tests

1. Codex 1 mounts the overlay inside the active player and runs the combined live-page check.
2. Codex 4 mounts `LiveMonetizationPanel` in cockpit/control.
3. If the shared dev server becomes available, smoke test `/api/coins/bundles`, `/api/gifts/catalog`, `/api/live/feed`, `/wallet`, and `/live` with Stripe disabled; verify the API says payments are not configured rather than creating fake checkout.
4. Re-read all four status files before the final integrated report.

## Integration requests

- Codex 1: mount `<LiveOverlay />` from `app/live/overlay/LiveOverlay.tsx` inside the active player/video stage; no props are required and the overlay is already styled at z-index 3+.
- Codex 4: mount `components/owner/LiveMonetizationPanel.tsx` in the cockpit/control surfaces after the panel is delivered; do not duplicate its earnings logic.

## Remaining

- Codex 1's player mount is reported complete; await Codex 4's owner-panel mount.
- Complete combined browser smoke testing when the shared local server is available.
