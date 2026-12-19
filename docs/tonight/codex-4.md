# Codex 4 — owner controls status

`CODEX_4_OWNER_CONTROLS=PARTIAL`

## Files changed

- `components/owner/OwnerLiveOperations.tsx`
- `app/owner/cockpit/page.tsx`
- `app/owner/control/page.tsx`
- `app/live/GuestStage.tsx`
- `app/live/GuestStage.module.css`
- `app/live/guest/page.tsx`
- `app/live/guest/GuestJoinClient.tsx`
- `docs/tonight/codex-4.md`

## What works

- Owner-only operations surface is mounted in both Cockpit and Control.
- Guest invite creation, private URL copy, request polling, admit, reject/remove, mute, and unmute use Codex 1 APIs.
- Chat moderation reads persisted messages and supports hide/restore, block/unblock, read-only mode, slow mode, and blocked-word updates.
- Restream destinations are read from the real provider API. Unconfigured Restream is shown as `not configured`; no provider state is faked.
- `/live/guest?token=...` validates the invite, previews local camera/microphone, submits a real guest request, polls live events for admission/removal, and exposes waiting/admitted/ended states.
- `GuestStage` supports host-only and host-plus-one-guest layouts, collapses safely when the guest leaves, and switches to a vertical layout on mobile.

## What remains

- `LiveRoom.tsx` still needs Codex 1 to mount `GuestStage` and the Codex 3 overlay in the active player area.
- The guest page currently reports admission and keeps the local preview open; the host-side WebRTC/media-channel connection must be wired by the live-room owner.
- `LiveMonetizationPanel.tsx` was not present when this pass ran, so it was not imported or duplicated. Mount it from Codex 3 when available.
- `npx tsc --noEmit` is blocked by existing Codex-3 errors in `app/api/live/gifts/route.ts`, `app/api/live/gifts/summary/route.ts`, `lib/monetization/broadcasts.ts`, `lib/monetization/feed.ts`, and `lib/monetization/gifts.ts`.
- Targeted ESLint could not run because the repository has no `eslint.config.js`, `eslint.config.mjs`, or `eslint.config.cjs` for ESLint 9.

## Requests for another owner

- Codex 1: mount `GuestStage` in `LiveRoom.tsx`; use the admitted participant `mediaChannel` to connect the guest media path and expose session-ended state to the guest if desired.
- Codex 3: provide `components/owner/LiveMonetizationPanel.tsx`; Codex 4 can mount it in the Cockpit and Control shells once present.

## Exact test steps

1. Sign in as an owner and open `/owner/control` or `/owner/cockpit`.
2. Start an active live session, click `Invite guest`, and copy the generated `/live/guest?token=...` URL.
3. Open the URL in a signed-in guest browser, validate the invite, enable camera/mic, and click `Join guest stage`.
4. In the owner console, confirm the request appears, then test `Admit`, `Mute`/`Unmute`, and `Reject`/`Remove`.
5. In the owner console, toggle chat read-only/slow mode and save blocked words; hide/restore and block/unblock a persisted message.
6. Load the Restream panel with and without provider credentials; verify the unconfigured state is truthful and connected channels reflect provider responses.
7. Run `npx tsc --noEmit` and `git diff --check`; distinguish the listed pre-existing monetization errors from Codex-4 files.

## Current Social UI pass

- Current task: remove the Social page's pill-style module strip and move those modules into the rightmost three-line menu.
- Files changed: `app/_sir/SiteShell.tsx`, `app/_sir/SiteShell.module.css`, `app/social/SocialWorkspace.tsx`, and `app/social/SocialWorkspace.module.css`.
- The shared header now orders search, wallet, account, then the three-line menu at the far right. Social passes its module list into a native disclosure menu with the active module marked; no provider or production credentials are involved.
- No files were overwritten or deleted. Existing unrelated dirty files remain untouched.
- Dependencies: none; this pass does not touch LiveRoom, WebRTC, TURN, gifts/coins, auth, guests/co-hosts, database schema, or Restream routes.
- Validation: `npx tsc --noEmit` PASS; `git diff --check` PASS.
