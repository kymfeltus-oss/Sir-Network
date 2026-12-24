# SIR. NETWORK mobile UAT runbook

This is the phone-first walkthrough for the current shipped client. It is a responsive web client, not a compiled native iOS/Android app.

## 0. Test setup

Use a disposable database so the walkthrough cannot touch real local records.

```powershell
$env:SIR_DB = "$PWD\data\sir-mobile-demo.sqlite3"
$env:PORT = "8091"
& .\.venv\Scripts\python.exe server.py
```

Open the app at `http://127.0.0.1:8091` in a mobile viewport:

- Primary: 390 x 844, portrait.
- Secondary: 360 x 800, portrait.
- Rotate once to landscape for the overflow pass.

Use a new mock database for a clean run. Record each result as `PASS`, `FAIL`, `BLOCKED`, or `N/A`, with the route and visible error message.

## 1. Mock data pack

Create these local-only accounts through the normal registration flow:

| Actor | Email | Handle | Password | Purpose |
|---|---|---|---|---|
| Maya Member | `maya.member@example.test` | `maya_member` | `MayaMember!2026` | visitor/member actions |
| Jordan Creator | `jordan.creator@example.test` | `jordan_creator` | `JordanCreator!2026` | channel, publishing, access, live |
| Sam Creator | `sam.creator@example.test` | `sam_creator` | `SamCreator!2026` | follow, message, collaboration |
| Avery Brand | `avery.brand@example.test` | `avery_brand` | `AveryBrand!2026` | brand workspace |
| Network Admin | `network.admin@example.test` | `network_admin` | `NetworkAdmin!2026` | admin-only moderation |

Grant admin only to the last account using the local operator command after registration. Do not use real email addresses or passwords.

Create these records from Jordan’s creator workspace:

| Type | Title / name | Key values to verify |
|---|---|---|
| Channel | `Midnight Culture` / `midnight_culture` | category `Culture`, public |
| Article | `The New Independent Voice` | published, public |
| Article | `Members Field Notes` | published, members-only |
| Broadcast | `Midnight Live: The First Room` | published, format `broadcast`, HTTPS source optional |
| Replay | `After Hours Replay` | published, format `replay` |
| Event | `Culture in Motion Meetup` | schedule, location, published |
| Membership tier | `Backstage Circle` | amount `1500` cents, published |
| Product | `SIR Field Journal` | amount `2500` cents, published |
| Giving campaign | `Youth Arts Fund` | target `500000` cents, published |
| Sponsorship campaign | `Midnight Culture Partnership` | amount `500000` cents, published |
| Contact | `Taylor Example` | `taylor@example.test`, consent checked |
| Contact | `No Consent Example` | `noconsent@example.test`, consent unchecked |
| Social text post | `The room is open` | published, public, `#culture #sirnetwork` |
| Social photo post | `A city in motion` | published, attach a small JPEG/PNG/WebP |
| Social video post | `One minute of motion` | draft first, direct HTTPS source |
| Social poll | `What moves you?` | options `Music`, `Fashion`, `Community` |
| Story | `Tonight in the city` | published photo story |
| Circle | `Independent Voices` | public community |

Use Maya to follow Jordan’s channel, follow Sam’s Social account, like/save/repost a public post, RSVP to the event, comment, and test member-only access. Use Sam to receive a follow/message/collaboration interaction. Use Avery to create a brand profile and campaign. Use the admin account for reports and audit verification.

## 2. Start-to-end mobile journey

### A. Shell and guest navigation

- [ ] Load `#discover`. Verify the header logo, menu, search, wallet, account button, main content, and bottom navigation all fit at 390 px without horizontal scrolling.
- [ ] Tap the logo. Expected: `#discover`.
- [ ] Tap the hamburger/menu. Expected: `#network` and four menu groups.
- [ ] Tap Search. Expected: `#search` with the discovery search form.
- [ ] Tap Wallet. Expected: `#wallet`; guest sees sign-in, zero/blank balance, disabled purchase controls.
- [ ] Tap Account. Expected: `#you`; guest dashboard offers Create account and Sign in.
- [ ] Tap each bottom-nav item: Discover, Live, Social, Access, You.
- [ ] Use browser back/forward after each navigation. The correct hash page and active tab must return.

### B. Discovery and launch

- [ ] On Discovery, verify ticker, Discover/Following/Live/The Edit/Events chips, founder hero, launch card, district tiles, creator cards, events, and network venue links.
- [ ] Tap `Following` while signed out. Expected: guest gate and return path preserved.
- [ ] Tap `Meet Sir William`. Verify founder page, approved founder artwork, founder copy, channel link state, Explore live, Social, and launch card.
- [ ] Tap `Launch details & RSVP`. Verify launch copy, date/location/time, Join Live, Meet Sir William, and RSVP behavior.
- [ ] As Maya, tap RSVP. Verify the button changes to Cancel RSVP and `You > My events` shows the event.
- [ ] Tap `The Edit`, `Events`, `Shop`, `Giving`, and `Connect` from the city tiles. Verify category headings, cards, empty states, and View all/Explore links.
- [ ] Tap `Creators`. Search for `midnight`; open Jordan’s channel; verify creator count, Follow/Unfollow, memberships, videos, and Message creator.
- [ ] Follow Jordan. Return to `#discover/following`; verify the following feed changes from the empty state to Jordan’s published content.
- [ ] Tap a card into `#record/:id`. Verify media/body, type/state/visibility, Like, Save, Share link, Report, Block author, creator link, Edit (owner only), comments, and event RSVP where applicable.

### C. Registration, onboarding, profile, logout

- [ ] From guest state, open Register. Verify required name, handle, email, and 12+ character password validation.
- [ ] Submit Maya’s mock account. This is the first-time setup boundary.
- [ ] Complete onboarding step 2: optional avatar, bio, website, Next, Skip, and 150-character counter.
- [ ] Step 3: select multiple interests, verify selected/aria-pressed state, Next, Back.
- [ ] Step 4: Follow a suggested account, verify button changes to Following, Next, Back.
- [ ] Step 5: choose Enter Social Feed, finish, verify redirect and persisted role preference.
- [ ] Repeat with Jordan and choose Set Up Creator Society. Verify the account is still only a preference until the existing creator setup is completed.
- [ ] Open `#profile`. Update display name, bio, interests, alert opt-in, and profile photo if desired. Verify values survive reload.
- [ ] Open `#you`. Verify wallet, active passes, following count, RSVP count, Saved, Watch library, Social collection, Messages, Notifications, My events, creator/brand/admin workspaces, help, and Sign out.
- [ ] Tap Sign out. Verify session ends and protected pages return to an auth gate.
- [ ] Sign back in. Verify the intended return route and data remain.

### D. Live / video hub

- [ ] Open `#live`. Verify ON AIR hero, Creator studio, tabs: All videos, Watch now, Join live, Scheduled listings, Replays, Recorded videos, Following, Saved.
- [ ] Use video search with `Midnight`; verify `#live/search` behavior and clear-search path.
- [ ] Open a broadcast card and verify cover/source, video controls, poster, title, chat polling, comment form, and COINS link.
- [ ] Open a replay and recorded video. Verify the correct catalog label and playback/listing fallback.
- [ ] Open Following and Saved while signed out. Expected: sign-in gate.
- [ ] As Jordan, open Creator studio. Verify local camera/mic preflight, Test camera & mic, Stop preview, Create broadcast listing, and existing listings.
- [ ] Only when explicitly authorized, test the browser camera/microphone permission prompt. Verify the preview is local-only and Stop preview releases the tracks.
- [ ] Create/edit a broadcast listing: format, cover URL, HTTPS source, schedule/timezone, visibility, state. Verify it appears in the catalog and owner workspace.

### E. Social Strip

Open `#social` and verify the mobile nav exposes Feed, Reels, Create, Explore, and Profile. Test these views:

- [ ] Feed / For you: story rail, Your story, Following tab, quick composer, post cards, load more.
- [ ] Following: only followed accounts’ recent posts; empty state links to creators.
- [ ] The Buzz / Trending: topic strip, hashtag search, results.
- [ ] In Motion / Reels: video grid and detail open.
- [ ] The Tea: search and conversation cards.
- [ ] Stories: story rail, story viewer, previous/next, auto-advance toggle, story reply.
- [ ] Saved and Reposts: protected personal collections.
- [ ] Circles: search circles, load more, create circle, open circle, Join/Leave, post to circle, owner Edit circle.
- [ ] Directory: search people, open profile, followers/following lists, creator-channel link.
- [ ] Profile: Posts, Reels, Saved, Reposts, Drafts, Edit profile, Story Highlights, Creator tools.

For a published post, verify every touch target:

- [ ] Like/unlike and count.
- [ ] Open Comments, add comment, older comments, edit own comment, remove own comment.
- [ ] Repost/unrepost and count.
- [ ] Share sheet, Send in Messages, Copy link.
- [ ] Save/unsave.
- [ ] Poll option selection and vote percentages.
- [ ] Three-dot options: Open conversation, Report, Block author, Edit content, Remove post where owner-appropriate.
- [ ] Source/Receipts external link opens safely in a new tab.

For Create, verify the two-step wizard:

- [ ] Step 1: title, caption, post type Text/Photo/Video/Audio/Poll, media URL, native photo file, source URL, circle.
- [ ] Step 2: audience Public/Members only, Publish now/Save draft, Back, Save local draft, Clear local draft.
- [ ] Guest behavior: local draft is retained; publishing/commenting/reporting/circle creation sends the user to sign in without losing intended input.
- [ ] Signed-in behavior: publish opens detail, draft appears in Drafts, owner can Edit, Schedule, or Remove.
- [ ] Verify draft scheduling with a future local datetime, Calendar, Change schedule, Cancel schedule, and automatic publication.
- [ ] Verify Media Vault upload, 650 KB/format validation, Create photo post, and Delete unused photo. Do not delete attached media during the first pass.
- [ ] Verify Stories expire from the live tray after 24 hours, remain in archive, and can be selected into a Highlight. Verify existing Highlight delete behavior.
- [ ] Verify Social profile fields: name, bio, website, location, category, current note, avatar, private account, Save.
- [ ] Verify Messages: privacy mode off/following/all, Find someone, open thread, send text/photo/share, mark read, remove own message, report another message, block account.
- [ ] Verify Activity: follow requests Accept/Delete, Mark all read, Social privacy, newest/older notifications.
- [ ] Verify Social command center: metrics, Create content, Media Vault, Calendar, Content workspace, Stories, CRM, Analytics, Brands, Reposts, Integrations, Circles, Messages, Notifications.

### F. Access / memberships

- [ ] Open `#access`. Verify Explore, Following, My passes, Creator tools, search, membership cards, and membership-disabled billing notice.
- [ ] Open Jordan’s tier. Verify price, benefits, creator channel, Sign in/My passes, and owner Edit offer.
- [ ] As Maya, open `#access/passes`. Verify empty passes before any entitlement; no payment is taken.
- [ ] As Jordan, open `#access/creator`. Verify Create membership, Publish exclusive article, Broadcast studio, billing notice, tier cards, Edit membership, View public offer.
- [ ] Confirm checkout controls are visibly unavailable rather than pretending a purchase succeeded.

### G. Creator, brand, CRM, collaboration, finance

- [ ] `#creator`: guest gate; member without channel sees channel setup; Jordan sees creator command center.
- [ ] `#new/article`, `#new/live`, `#new/event`, `#new/tier`, `#new/product`, `#new/giving`, `#new/contact`, `#new/collab`, and `#new/campaign`: validate required fields, state, visibility, amount, source, schedule, consent, target creator, and split.
- [ ] `#library`: verify owner-only content list and Edit links.
- [ ] `#crm`: add consented and non-consented contacts; export consented contacts only; verify the non-consented contact is excluded.
- [ ] `#collab`: Jordan proposes to Sam; Sam verifies Received, Accept, Decline; Jordan verifies Sent decision.
- [ ] `#brands`: Avery saves brand profile, creates campaign, sees creator discovery; creator sees campaign where permitted.
- [ ] `#analytics`: verify actual followers/likes/content inventory only; no estimated reach.
- [ ] `#revenue`: verify no fabricated revenue and link to actual wallet ledger.
- [ ] `#wallet`: verify actual balance/ledger readout and disabled coin purchase/gift controls.
- [ ] `#tickets`: verify launch and event RSVPs; cancel launch RSVP and confirm it disappears/updates.

### H. Moderation, privacy, help, admin

- [ ] Report a public record and a Social post with a mock reason. Verify confirmation and that the user returns to the content.
- [ ] Block Jordan from Maya. Verify content disappears, follow state is removed, and `#blocked` lists Jordan with Unblock.
- [ ] Unblock Jordan. Verify content/follow controls return according to current state.
- [ ] As Network Admin, open `#admin`. Verify accounts, channels, reports, moderation Hide/Dismiss, and audit history.
- [ ] Open `#message-admin`. Verify reported-message body/reason and Hide message/Dismiss report.
- [ ] Open `#launch-admin`. Verify launch copy, RSVP count, founder assignment, Save launch details, Find creator channels, View founder page.
- [ ] Open `#help`. Verify connected vs not-connected capabilities and no promise of unsupported features.

## 3. UI-to-data mapping

| Mobile control | Client route | API mapping | Expected persisted/read result |
|---|---|---|---|
| Register / Sign in | `/account?mode=register`, `/account?mode=login` | `POST /api/auth/signup/*`, `POST /api/login` | `users`, `sessions`; `me` refresh |
| Sign out | `#you` | `POST /api/logout` | session removed; guest shell |
| Profile save | `#profile` | `POST /api/profile` | user profile/preferences updated |
| Social profile save | `#social/profile-edit` | `PUT /api/social/profile` | social identity/private setting updated |
| Avatar/photo upload | onboarding, vault, Social | multipart `/api/users/me/avatar` or `POST /api/social/media` | stored local media; URL attached to profile/post |
| Channel save | `#creator` | `POST /api/channel` | `channels` row; creator appears in discovery |
| Brand save | `#brands` | `POST /api/brand` | `brands` row |
| Follow creator | discovery/channel | `POST /api/follow/:channel_id` | channel follow state/count |
| Follow Social account | Social profile | `POST /api/social/accounts/:uid/follow` | account follow/request state |
| Record create/update | `#new/*`, `#edit/*` | `POST/PUT /api/records` | `records` row with `kind`, `extra`, `visibility`, `state` |
| Like/save/repost/RSVP | record detail | `POST /api/records/:id/action` | `actions` row and returned active state |
| Social post | `#social/compose` | `POST /api/social/posts` | `records` + `social_details` |
| Social edit/archive | Social owner tools | `PUT /api/social/posts/:id`, `POST .../archive` | title/body/state changed; audit retained |
| Comment | record/Social detail | `POST /api/records/:id/comments` or `POST /api/social/...` | `comments` row; count/chat refresh |
| Poll vote | Social detail | `POST /api/social/posts/:id/vote` | vote selection and percentages |
| Circle | Social Circles | `POST/PUT /api/social/circles*` | circle row, membership, circle post visibility |
| Schedule | Social Calendar | `PUT /api/social/schedule/:id`, cancel endpoint | pending/failed/published schedule state |
| Messages | Social inbox/thread | `/api/social/messages*` | message, read, report, remove/block state |
| Stories/Highlights | Social Stories | `/api/social/stories*`, `/api/social/highlights*` | story expiry/archive/highlight membership |
| Membership view | Access | `GET /api/memberships`, records/catalog | read-only entitlement/offer state; checkout disabled |
| Wallet | `#wallet` | `GET /api/dashboard` | actual balance/ledger; no purchase mutation |
| CRM export | `#crm` | `GET /api/contacts/export` | consent-filtered download |
| Moderation | `#admin` | `GET /api/admin`, `POST /api/admin/report/:id` | report state and audit row |
| Launch RSVP | `#launch` | `POST /api/launch/rsvp` | launch RSVP in dashboard/tickets |

## 4. Mobile-specific acceptance bar

Every page/action above passes only if:

- No horizontal page scroll at 360 px or 390 px.
- Bottom navigation remains reachable and active state is obvious.
- Tap targets are usable with a thumb; no button is clipped by the safe area or keyboard.
- Forms keep focus, show field-level validation, preserve input on recoverable auth gates, and restore after back navigation where designed.
- Loading, empty, error, unauthorized, and disabled states are explicit and readable.
- Dialog/overlay routes lock background scroll, expose a close control, and return to the prior Social page.
- Images have useful alt text; video/audio controls remain native and inline.
- External links are marked safe and do not silently transmit mock data.
- Destructive actions are visibly separated and require the displayed confirmation step.

## 5. Known intentional blockers

Mark these `N/A — launch gate`, not as product failures: email verification/recovery, MFA, account deletion, push delivery, native video storage/transcoding, managed broadcast ingest, multi-guest studio, third-party social OAuth/publishing, membership checkout, coin purchase, gifting, payouts, refunds, donation processing, product checkout/fulfillment, contracts/invoices, and external analytics imports.

