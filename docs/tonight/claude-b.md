# Claude B — host phone screen, camera, video quality, recording, TURN

Status file. Only Claude B writes here.

## Done (before the split, already committed and live on sirwilliamnetwork.live)

- Remote camera viewer fixes (commit 4aca055) and Cloudflare Realtime TURN (commit f3fe729), deployed
  as `sir-network-c0fkpgs8u`. Checked on the live site: TURN logins are issued only while live or to the
  camera page's own session, a relay-only connection worked, and no secrets appear in public files.
- Vercel production has `CLOUDFLARE_TURN_KEY_ID`, `CLOUDFLARE_TURN_KEY_SECRET`, `CLOUDFLARE_TURN_TTL`.

## Done tonight (not committed; ready for Claude A's combined check)

### Live frame + video fill the phone screen (user request)
Before (seen on the live site, 375x812 phone): frame 321x570 with page margins, below the title, and the
video was a wide strip (321x181) at the top of the frame opening; the bottom 60% of the frame was empty.

Now, on phones (max 600px wide) while live:
- The frame spans the full screen width and exactly the height between the site header and the bottom
  menu (both measured on the page, so it fits every phone).
- The video fills the frame opening exactly (cover).
- When the player appears, the page scrolls it into place under the header, and re-aligns if something above
  it loads late. It stops as soon as the viewer scrolls, touches or types, and after 10 seconds.
- Desktop and tablet unchanged (16:9 box).

Files (all Claude B's): `app/live/players/players.module.css` (new, the players' own styles),
`app/live/players/useFitStage.ts` (new), `app/live/players/DirectCameraViewer.tsx`,
`app/live/players/HlsViewer.tsx` (use the new styles; optional `framed` prop, default on; `children` kept).
LiveRoom.module.css's `.playerShell` / `.framed` rules no longer reach the players (only the offline placeholder).

Checked locally (fake test camera live on the local dev server, then ended): at 375x812, 390x844, 430x932 and
360x780 the frame is edge to edge, from the header's bottom to the menu's top (within 1px), the video equals
the frame opening, no sideways scrolling, "Camera feed connected.", no page errors. Desktop 1280x800: 16:9
box as before. `npx tsc --noEmit`: no errors in these files.

### Overlay layering inside the stage (for Claude A)
Video z-index 1, frame art 2, status note 3, Enable-audio button 4. Put the chat/gift overlay at z-index 3+.

## Requests

### To Claude A (owner of `app/live/LiveRoom.tsx`)
- Optional: on phones while live, render the player above the title and "Watch live." block so the one-time
  scroll isn't needed. Not required; the stage already aligns itself.

## How to test
- Phone width (e.g. 375x812) on `/live` while a camera broadcast is live: the frame touches both screen edges
  and fills from under the header to the bottom menu; the camera picture fills the frame opening.

## Next (Claude B's list)
1. TikTok-style host screen on `/owner/publish/camera`.
2. Live quality numbers (bitrate, frames per second, lost packets).
3. Local recording of the camera broadcast.
4. Per-viewer bitrate cap (720p).
