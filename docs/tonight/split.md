# SIR LIVE — tonight's 4-way split, version 2 (who owns which files)

Version 2 replaces version 1. Change: two chats were both building gifts and coins and overwrote each other.
Gifts & coins now belong to one Codex chat, end to end. Claude A takes the live-room backend instead.

Four AI chats work in this same folder at the same time: **Claude A**, **Claude B**, **Codex Gifts**, **Codex Owner**.
Every file has exactly ONE owner. If two chats never edit the same file, nobody overwrites anybody.

## Rules for all four chats

1. **Before editing any file, check below that you own it.** New files go only inside folders you own.
   If a file you own changed and you didn't change it, stop and tell the user. Don't overwrite it.
2. **Need something in a file you don't own?** Don't touch it. Build your part in your own files, then write the
   request in YOUR status file `docs/tonight/<your-name>.md` (claude-a.md, claude-b.md, codex-gifts.md,
   codex-owner.md). Read the other three status files every time you finish a piece of work. Only you write your own status file.
3. **No git changes and no deploys.** Do not run `git add`, `commit`, `stash`, `reset`, `checkout`, `restore`,
   `clean` or `vercel deploy`. Claude A does one combined check and the deploy at the end, only when the user says go.
4. **No new npm packages** without the user's OK (`stripe` is already installed).
5. **Sign-in is frozen.** Nobody edits `lib/auth.ts`, `proxy.ts`, `app/owner/layout.tsx`, `lib/live/auth.ts`,
   `next.config.mjs` or any `.env*` file. One exception: Claude A locks the control room to owners **only after
   the user confirms** they can sign in on sirwilliamnetwork.live with their own owner account.
6. **Database:** only Claude A changes the schema (`lib/db.ts`, `db/**`). Booleans go through `dbBool()` or SQL
   `TRUE`/`FALSE`, never a JS `true`/`false` parameter (local SQLite rejects it). Coins are whole numbers; money is in cents.
   Everything must work on SQLite (local) and Postgres (the live site).
7. This is **Next.js 16.5**: read `AGENTS.md` and the matching guide in `node_modules/next/dist/docs/` before writing Next.js code.
8. **Done means:** `npx tsc --noEmit` shows no errors in your files, you tried it on the local dev server
   (`npx next dev --port 3291`, or the `sir-dev` entry in `.claude/launch.json`), and your status file says what works,
   what doesn't, and how to test it.
9. Keep the live video working. If you break the live page or Go Live, fix that before anything else.

## Who owns what

### Claude A: live room page + live backend
Builds: live page layout (mounts the gift overlay inside the player and the guest split-screen), viewer heartbeat +
live viewer count, chat and reactions backend (moderation fixes, slow mode, read-only, blocked words), live sessions
and events, Restream backend (list channels, switch destinations on/off; needs the user's Restream token),
owner-only lock (after the user confirms), final combined check and deploy.

Owns:
- `app/live/LiveRoom.tsx`, `app/live/LiveRoom.module.css`, `app/live/page.tsx`, any other file directly in `app/live/`
  not listed for someone else
- `lib/db.ts`, `db/**`, `scripts/migrate-postgres.mjs`, `package.json`, `package-lock.json`
- `lib/live/**` **except** `lib/live/direct-camera.ts` and `lib/live/ice-config.ts`
- `app/api/live/{session,events,guest,reactions,chat,presence,production,spotlight}/**`
- `app/api/owner/{live,chat,broadcast,publisher,restream}/**`, `lib/owner/restream.ts`
- `docs/live-platform-contract.md`, `docs/tonight/split.md`

Provides to the others:
- `lib/live/presence.ts` → `countLiveViewers(sessionId: string): Promise<number>`, plus the heartbeat `POST /api/live/presence` (sent by the live page).
- `lib/live/engagement.ts` → `recentLiveReactions(sessionId: string, sinceMs: number)` → `{ id, reaction, at }[]`.
- Existing: `readLiveChat()` in `lib/live/chat.ts`, `POST /api/live/chat`, `POST /api/live/reactions`, `GET /api/live/session`.

### Claude B: host phone screen, camera, video quality, recording, TURN
Builds: TikTok-style host screen on `/owner/publish/camera` (full-screen vertical video, chat + gifts scrolling over
it, viewer count, flip camera, mute, End), live quality numbers from `getStats`, local recording of the camera
broadcast, per-viewer bitrate cap. TURN is already live (commit f3fe729).

Owns:
- `components/owner/OwnerCameraPublisher.tsx`, `components/owner/OwnerCameraPageClient.tsx`
- `app/owner/publish/**`, `app/owner/OwnerCamera.tsx`
- `app/live/players/**`
- `lib/live/direct-camera.ts`, `lib/live/ice-config.ts`, `app/api/live/ice-servers/**`, `app/api/live/signaling/**`, `app/api/stream/**`
- `scripts/read-camera-diagnostics.mjs`

Reads (doesn't edit): `GET /api/live/feed` (Codex Gifts) for chat, gifts and viewer count on the host screen.

### Codex Gifts: gifts and coins, end to end
Builds: coin wallet, Stripe checkout + webhook, gift catalog, send gift (atomic and idempotent), the live feed
(`GET /api/live/feed`: chat + gifts + reactions + top supporters + viewer count in one poll), and the viewer overlay
drawn on top of the video: chat list + chat box, reaction buttons with floating hearts (`POST /api/live/reactions`),
gift tray, "Get Coins" window, gift animations (trails, x2/x3 combos, big center bursts), supporter callouts.
Also the owner earnings panel component.

Owns:
- `lib/monetization/**`, `app/api/coins/**`, `app/api/wallet/**`, `app/wallet/**`
- `app/api/gifts/**`, `app/api/live/gifts/**`, `app/api/live/feed/**`, `public/gifts/**`
- `app/live/overlay/**` (move `app/live/useLiveFeed.ts` and `app/live/GiftAnimationLayer.tsx` in here)
- `components/owner/LiveMonetizationPanel.tsx`, `docs/live-monetization-plan.md`

Delivers: `app/live/overlay/LiveOverlay.tsx`, default export `<LiveOverlay />` with no required props. Claude A mounts
it inside the player (`<DirectCameraViewer channel={...}><LiveOverlay /></DirectCameraViewer>`, same for `HlsViewer`).
The players draw the frame art at z-index 2, so the overlay needs z-index 3 or higher. Must work on a 375px-wide phone.

Notes: `lib/monetization/feed.ts`, `app/api/live/gifts/summary/route.ts` and `public/gifts/*.svg` were written by
Claude A before the hand-off. They're now yours to keep, rewrite or delete. Today's typecheck errors are all in
your files, so fix them first. Sending gifts with the shared test account is blocked on purpose. `.env.local` has a
restricted Stripe key (`rk_live_…`) while the code requires `sk_live_…`, so purchases show as disabled until the user fixes the key.

### Codex Owner: owner screens (guests, moderation, multistream)
Builds: guest flow UI (Invite guest button, guest list with admit / mute / remove in the control room; a guest page
where the guest's phone camera joins; a `GuestStage` split-screen component that Claude A mounts on the live page),
moderation controls in the owner screens (slow mode, read-only, blocked words, hide, block user), multistream
destination switches wired to Claude A's Restream API, and mounting `LiveMonetizationPanel` in the control room and cockpit.

Owns:
- `components/owner/**` **except** `OwnerCameraPublisher.tsx`, `OwnerCameraPageClient.tsx`, `LiveMonetizationPanel.tsx`
- `app/owner/**` **except** `app/owner/publish/**`, `app/owner/OwnerCamera.tsx`, `app/owner/layout.tsx`
- `app/live/guest/**` (guest page), `app/live/GuestStage.tsx`, `app/live/GuestStage.module.css`
- `lib/owner/**` **except** `lib/owner/restream.ts`
- `app/api/owner/{show-setup,graphics,countdown,audio,vmix}/**`

Uses (doesn't edit): guest APIs `app/api/live/guest/**` and `app/api/owner/live/guests/**` (Claude A), chat settings in
`app/api/owner/chat` (Claude A), `GET /api/live/gifts/summary` (Codex Gifts).

## Things only the user can do
- **Restream access token** (with YouTube and Facebook connected in Restream). Instagram and TikTok only work if those
  accounts have live stream keys.
- **Stripe:** make a full secret key (`sk_live_…`) or give the restricted key Checkout + webhook permissions. The live
  site's Stripe webhook must point to `https://www.sirwilliamnetwork.live/api/coins/webhook`.
- **Owner sign-in check** before the control room is locked.
- **Go word for the deploy.**
