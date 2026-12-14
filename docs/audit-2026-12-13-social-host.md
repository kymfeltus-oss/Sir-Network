# SIR. NETWORK — Social/host audit: confirmed defects, reconciliation and regression results

Date: 2026-12-13 (reconciled against the working tree the same day). Scope: SIR host app (`SIR_Network_Application`), Social, Discover and the host-side `#live` page scripts. Live broadcast/production features and the standalone Live app were out of scope; the standalone Live/Production transplant was not resumed.

Origin legend: **Regression** = introduced by the Next.js migration (works in `server.py` / baseline 9d4345a). **Pre-existing** = same defect in the baseline. **Deferred** = route intentionally left as an explicit 501.

## Executive status

- **Committed together with this report** as one commit on top of `f542b2b Restore migrated admin API routes`: 13 modified files, 8 new route files and this document. Production migration and deployment follow this commit; their results are recorded outside this file.
- All confirmed defects in the repair set are fixed. They pass:
  - TypeScript and the production build;
  - SQLite 46/46;
  - Postgres 17 46/46;
  - the signed-in browser smoke;
  - 375/768/1280 layout.
- **The `#live` `/api/stream/status` loop is fixed.** Before: about 250 requests per second. After: 10 requests in 40 s, with polling stopping on leave. This corrects the earlier report: the loop was in the Live **chat** block, not the stage block.
- **Deferred (501) features no longer have visible entry points.** This includes the admin-only Production Cockpit / "Broadcast studio" links, which are hidden temporarily until the Live + Production transplant resumes. The cockpit implementation is unchanged.
- **Deploy prerequisite:** run `npm run db:migrate` against production Postgres with this deploy. The JSONB repair block is present (uncommitted) and was verified on the disposable Postgres 17:
  - it is idempotent;
  - it touches only malformed rows;
  - it succeeded twice.

  It was **not** run against production.
- **Content/post reporting is restored** end to end: report → admin queue → hide.
- **Message reporting is NOT restored.** Messaging and message-report moderation are still unmigrated 501s, and their UI entry points are now hidden.

## Confirmed defect table (severity order)

| # | Sev | Category | User-visible impact | Exact root cause | File / route | Repair applied | Origin | Status |
|---|---|---|---|---|---|---|---|---|
| 1 | Critical | Performance / request loop | Discover fired ~260 `GET /api/live/spotlight` per second (1,307 in 5 s) | Spotlight IIFE: `MutationObserver(#main,{childList,subtree})` → `mount()` → `hydrate()` writes into `#main` → observer fires again | `public/sandbox-ui.js` (Discover spotlight), `/api/live/spotlight` | Hydrate once per mounted screen (identity guard), one 30 s interval, cleanup on leave | Regression (46f0231) | Fixed: 1 request on enter, 1 per 30 s, 0 after leaving |
| 2 | Critical | Performance / request loop | `#live` fired ~250 `GET /api/stream/status` per second (1,253 in 5 s) | **Live chat IIFE** (`sandbox-ui.js` ~line 84): `MutationObserver(#main,{childList,subtree})` → `mount()` → unconditional `hydrateChat()` → writes chat markup into `#main` → observer re-fires. The stage IIFE observes without `subtree`, so it did not loop, but it rebuilt and re-hydrated its shell after the app's async `#live` re-render, so entry loaded twice | `public/sandbox-ui.js` (Live chat + Society Live stage blocks) | Discover pattern in both blocks. **Chat:** `mounted` identity guard ignores the observer's own writes and a briefly-missing shell, with one 5 s interval and `destroy()` on leave. **Stage:** re-attaches the same shell after the re-render instead of building a new one, with one 30 s interval and `destroy()` on leave | Regression (46f0231) | Fixed: 10 calls in 40 s, 0 after leave, no duplicate timers (results below) |
| 3 | Critical | Confirmed functional bug (access control) | Anyone (incl. anonymous) could read, like, comment on drafts, CRM contacts (with email), collabs addressed to others, and admin-hidden posts by id | `findRecord` only excluded `archived`/members-only; legacy `access()` rules were never ported (also ran a wasted 48-row `listRecords` query) | `lib/sir.ts` `findRecord`; `/api/records/{id}`, `/comments`, `/action`, `/api/social/posts/{id}` | Mirror legacy `access()`: owner sees own; collab only to `extra.target`; others need published public kind, no block, entitlement for members | Regression | Fixed: other/anon denied, owner/target allowed; admin "hide" now actually hides |
| 4 | Critical | Confirmed functional bug (data exposure) | `records?scope=following` and Discover "following" could list followed creators' drafts, contacts and collabs | `listRecords` applied the published-public-kind clause only to the `public` scope; legacy `records()` applied it to following/saved too | `lib/sir.ts` `listRecords`; `/api/records`, `/api/discovery` | Apply legacy clause to every scope except `mine`/`inbox` | Regression | Fixed (found by code trace; not reproduced before the fix) |
| 5 | Critical (Postgres) | Data-mapping | On Postgres every `records.extra` (and some `users.interests_json`) was stored as a JSON **string**; server-side JSON filters matched nothing (collab inbox empty, Stories view empty) | postgres.js serializes json/jsonb params with `JSON.stringify`; routes already pass `JSON.stringify(...)` → double encoding | `lib/db.ts` (Postgres client); `db/schema.postgres.sql` | Client `types.json` passes strings through. A per-row, shape-checked repair `DO` block in `db/schema.postgres.sql` handles existing rows (see Migration) | Regression (Postgres path) | Fixed: new writes stored as objects. Repair verified twice on disposable PG17; valid rows unchanged |
| 6 | High (Postgres) | Client-server contract mismatch | On Postgres ids/counts/timestamps came back as strings (`"17"`), breaking client `===` comparisons | int8 (BIGINT/BIGSERIAL/COUNT) parsed as string by default | `lib/db.ts` | `types.bigint` parses int8 to Number (matches SQLite) | Regression | Fixed |
| 7 | High (Postgres) | Confirmed functional bug | Record comments, collab inbox and Social badge summary returned 400 on Postgres | `c.hidden=0` / `removed=0` compare BOOLEAN to integer; `extra LIKE` on JSONB | `app/api/records/[rid]/comments`, `app/api/social/summary`, `lib/sir.ts` inbox | `NOT c.hidden`, `NOT removed`, dialect-aware `extraText()` (`->>` / `json_extract`) | Regression | Fixed |
| 8 | High | Confirmed functional bug | Opening the app at `http://127.0.0.1:…` made every POST/PUT/PATCH/DELETE return 403 | `proxy.ts` compared Origin to `nextUrl.origin`, which Next normalizes 127.0.0.1 → localhost | `proxy.ts` | When `SIR_ORIGIN` is unset, also accept `protocol//Host`; foreign origins still 403 | Regression | Fixed |
| 9 | High | Routing / migration gap | Social post detail comments failed (501) | `GET /api/social/comments/{rid}/page` not migrated | new `app/api/social/comments/[rid]/page/route.ts` | Ported legacy `social_comment_page` (paged, oldest→newest, block filter) | Regression | Fixed |
| 10 | High | Routing / migration gap | Social profile page (and the destination after profile save) failed with 501 | Profile loads `social/accounts/{me.id}/highlights`, not migrated; save itself worked | new `app/api/social/accounts/[account]/highlights` | Ported legacy highlights read (cover from story media in `records.extra`) | Regression | Fixed |
| 11 | High | Routing / migration gap | Creator/person profile, followers, following and account follow failed (501) | `social/accounts/{handle}`, `/posts`, `{uid}/follow`, `/followers`, `/following` not migrated | new `app/api/social/accounts/[account]/…` (5 routes) + `socialAccountPayload` in `lib/sir.ts` | Ported legacy contracts (UNION follower counts, block checks, follow = person + channel) | Regression | Fixed (follow → 1 follower, unfollow → 0) |
| 12 | High | Routing / migration gap | Reporting a post/article returned 501 | `POST /api/records/{rid}/report` not migrated | new `app/api/records/[rid]/report/route.ts` | Ported legacy `report` (access-checked insert into `reports`, feeds `/api/admin`) | Regression | **Content reporting restored.** Message reporting is still deferred |
| 13 | Medium | Unreachable / dead UI | Visible links and actions opened deferred features that failed with 501: Messages (top bar, You tile, person "Message", share "Send in Messages"), Activity/notices, Social studio / Creator tools, Story Highlights, Circles, Block author, story reply, comment edit/remove, poll compose/vote, photo-file upload, admin "Message reports", and the Production Cockpit / "Broadcast studio" / "Creator studio" links (`#studio`, `#admin/production`; the cockpit calls `owner/broadcast`) | The client kept entry points for routes left on the 501 catch-all | `public/index.html` (CSS), `app/api/social/posts/route.ts`, `lib/sir.ts` `socialItem` | CSS rules beside the existing `#creator` hide remove those entry points. The Production Cockpit has its own commented rule, temporary until the Live + Production transplant; `production-cockpit.js` is unchanged. New polls are refused server-side with "Polls are not available yet.", because Safari cannot hide `<option>`. Existing poll payloads get the legacy `votes`/`my_vote` shape | Regression | Fixed: admin crawl of 20 pages / 70 link patterns and a non-admin check found 0 visible entry points to a deferred route |
| 14 | Medium | Client-server contract mismatch | Repost showed "Unknown action." | Action route allowed only like/save/rsvp | `app/api/records/[rid]/action` | Allow `repost`; also ported legacy rules (published public only; RSVP only on events); added `reposts` scope/view | Regression | Fixed |
| 15 | Medium | Data-mapping / display | "Comments undefined", "Repost undefined", "undefined comments · undefined reposts"; no person links | Record payload lacked `comments`, `reposts`, `my_actions`, `owner_handle` (legacy `social_out` provided them); feed blanked `owner_handle` | `lib/sir.ts` (`RECORD_SELECT`, `recordOutput`), `app/api/social/feed` | Shared select adds handle + comment/repost counts + `reposted`; `recordOutput` adds `my_actions` | Regression (client unchanged from baseline) | Fixed |
| 16 | Medium | Data-mapping / display | Story rail showed broken image placeholders | (a) `social/feed` ignored `view`, so `view=stories` returned every post; (b) `social/posts` accepted media-less stories and unknown formats (legacy rejected them) | `app/api/social/feed`, `app/api/social/posts` (+`[rid]`) | Legacy view filters (stories/all/tea/shorts/following/saved/mine/reposts); ported legacy format/media/visibility validation | Regression | Fixed (rail: 0 empty images) |
| 17 | Medium | Unreachable UI | Creator buttons sent users to `#creator`, which redirects to `#social` | b18d301 hid the creator workspace but left its links | `public/index.html` | CSS hides `a[href="#creator"]`; redirect kept; workspace stays unreachable | Regression (intentional hide, incomplete) | Fixed |
| 18 | Medium | Display bug | Pink `.sf-badge` dots and other `[hidden]` elements showed | No global `[hidden]{display:none}`; component `display` rules overrode the attribute | `public/index.html` CSS | `[hidden]{display:none!important}` | Pre-existing | Fixed |
| 19 | Low | Confirmed functional bug | After signing in once via a guarded route (e.g. `#admin`), later sign-ins returned to that stale route | `takeReturn()` never reset in-memory `returnTo` | `public/index.html` | Reset `returnTo` to `discover` when consumed | Pre-existing | Fixed |

## Reconciliation against the working tree

The earlier "four changed files" summary was incomplete; the authoritative tree holds all of the fixes above. Before the commit, as of the final gate:

```
git status --short
 M app/api/records/[rid]/action/route.ts
 M app/api/records/[rid]/comments/route.ts
 M app/api/social/feed/route.ts
 M app/api/social/posts/[rid]/route.ts
 M app/api/social/posts/route.ts
 M app/api/social/summary/route.ts
 M db/schema.postgres.sql
 M docs/route-matrix.md
 M lib/db.ts
 M lib/sir.ts
 M proxy.ts
 M public/index.html
 M public/sandbox-ui.js
?? app/api/records/[rid]/report/
?? app/api/social/accounts/
?? app/api/social/comments/

git diff --stat → 13 files changed, 211 insertions(+), 51 deletions(-)
New (untracked): records/[rid]/report (21 lines); social/accounts/[account] route + posts, highlights, follow, followers, following (18/23/17/30/24/21); social/comments/[rid]/page (26)

git log -5 --oneline
f542b2b Restore migrated admin API routes
b18d301 Hide unfinished creator workspace
fc1d410 Fix onboarding completion and creator redirect
d5d1b35 Store hosted onboarding avatars without filesystem writes
6a5d45a Initialize production PostgreSQL schema
```

A repository grep confirmed each claimed fix in its file:
- Postgres json/int8 types;
- origin check;
- `findRecord` and `listRecords` access;
- comments hidden/block filters;
- profile, person, follower, following and follow routes;
- report;
- repost and the action rules;
- feed counters and `owner_handle`;
- story validation and view filters;
- `takeReturn`;
- the CSS hides;
- both `#live` lifecycle fixes.

The gate results below come from a fresh `next build` of this tree, not from earlier server state.

## Migration (production Postgres JSONB repair)

**Location.** It is the last block of `db/schema.postgres.sql`, committed with this report. In production, `scripts/migrate-postgres.mjs` resolves the same connection variable as the app (`DATABASE_URL_DATABASE_URL`, from the Neon integration). It runs with the rest of the idempotent schema through `npm run db:migrate`, which calls `scripts/migrate-postgres.mjs` → `sql.unsafe(schema)`. For each `records.extra` row that is a JSONB *string*, it parses the string's text and rewrites the row only when the result is an object. `users.interests_json` gets the same treatment, rewritten only when the result is an array. Text that does not parse is skipped per row, so one bad row cannot abort the migration. Each run reports a `sir json repair: records.extra N row(s), users.interests_json M row(s)` notice.

**Verified on a disposable PostgreSQL 17.12 container** (never production). Fixtures:

| Fixture | Rows |
|---|---|
| Malformed legacy rows | `{"format":...}` stored as a string; a legacy collab `{"target":"6"}` stored as a string; a legacy interests array stored as a string |
| Rows that must be left alone | valid object (including a nested escaped string); `{}`; plain string `hello`; unparseable `{broken`; an array-in-a-string `[1,2]` for `extra`; a valid array; a plain string; an object-string for interests |

| Run | Notice | Result |
|---|---|---|
| 1 | records 2, users 1 | Exactly the 3 malformed rows changed. The other 8 rows are md5-identical as whole rows. Afterwards `extra->>'target'='6'` finds the collab |
| 2 | records 0, users 0 | Snapshot identical to run 1 |

After all test traffic, every non-fixture row is stored correctly (`records`: 19 object, `users`: 8 array).

## Deferred (explicit 501), not defects of this repair set

Still unmigrated, verified to fall through to the 501 catch-all (56 client-called endpoints). Their visible entry points are hidden (defect #13):

- **Circles:** `social/circles*`. `social/feed?view=circle` returns an explicit 501.
- **Messaging:**
  - direct messages;
  - **message reporting** (`social/messages/item/{id}/report`);
  - **admin message-report moderation** (`admin/message-reports*`).

  The `direct_messages` table exists, but no messaging route reads or writes it. **Message moderation is not restored.**
- **Notices and follow requests:** legacy also wrote `social_notices` on like/repost/comment/follow; Next writes none.
- **Media upload / vault:** `social/media*`. Compose accepts a direct HTTPS media URL; file upload is hidden.
- **Highlights and stories:**
  - highlights create/view/delete;
  - stories archive and reply;
  - the story view receipt (`POST social/stories/{id}/view`), a silent background call with an empty `catch` and no UI.
- **Creator tools:** schedule/calendar, analytics, and account search directory (`social/accounts?q=`).
- **Other actions:**
  - block/unblock and collab decision;
  - post archive and poll vote;
  - comment edit/remove;
  - contacts export, sandbox billing and overlay state.
- **Pages reachable only by typing the URL:** `#blocked`, `#sandbox` and `#message-admin` have no visible links. If opened directly, they show the API's deferred message.

Behavior simplifications vs legacy, also deferred:
- **Trending:** ordered by recency, not engagement.
- **Stories:** don't expire (legacy used `social_details.expires`).
- **Comments:** the comment POST still allows commenting on your own draft.
- **Polls:** existing polls render without vote buttons.

## Out of scope, observed and left unchanged

- **Production Cockpit / Broadcast studio.** `#studio` and `#admin/production` render `public/production-cockpit.js`, which calls `owner/broadcast` (still a 501). Only their entry points are hidden (CSS); the routes and the cockpit code are unchanged. Opened by typed URL, admins see "Cockpit unavailable" and non-admins see "Administrator access required". Restore the links when the Live + Production transplant lands.
- **Two separate pollers on `#live`.** The page has two independent components, the stage and the chat, and each has exactly one interval (30 s and 5 s). Both read `stream/status`. Merging them into one shared poll would be a Live design change, so it is left for the transplant. **Do not carry the observer → hydrate pattern into the integrated Live implementation.**

## Other findings (not repaired)

- **`public/` backup files:** 9 tracked backup HTML copies (~26 MB) are publicly served.
- **Uploaded avatars in git:** 11 avatars are tracked in `public/assets/avatars`.
- **Avatar size on Vercel:** avatars are stored as data URLs (up to ~3.3 MB) in `users.avatar_url` and returned by `/api/me` and `users/suggested`.
- **Inline images:** `index.html` inlines ~4 MB of base64 images and is served `no-cache`.
- **Missing favicon:** `/favicon.ico` returns 404.
- **Dead code:** `app/page.tsx` is bypassed by the `/` → `/index.html` rewrite.
- **Silent failures:** empty `catch` blocks in `sfLoadBadges` and the story view receipt hide errors.
- **Ignored profile fields:** location/category/note/private on Social profile edit are ignored server-side. Pre-existing; legacy did the same.
- **Comment count lag:** the post-detail metrics line doesn't update after posting a comment until the next render (pre-existing client behavior).

## False positives

- **Crawler URLs:**
  - `#social/followers`, `#social/following-list` and `#social/person~1` opened without a valid argument;
  - `#edit/1`, `#social/edit~6` and `#social/archive~6` opened by a non-owner.
- **Test harness:** the first Postgres run reported "discovery following has no private records" as failing. The old check searched the serialized payload for `"id":N,`. On the fresh container, the private records were ids 1–3, and channels 1–3 appear in `discovery.channels`, so the check matched channel objects. A full walk of the payload on both databases finds no object carrying a private record id. The check now inspects each record item's id, kind and state, and passes on both databases.

## Admin routes (authoritative, commit f542b2b)

Unchanged and verified on both databases: 401 unauthenticated, 403 authenticated non-admin, 200 admin.

## Regression results (final gate, fresh build of this working tree)

| Gate | SQLite | Postgres 17 (disposable) |
|---|---|---|
| `tsc --noEmit`, `next build` | pass | pass |
| Repair gate `regress.mjs` | 46/46 | 46/46 |
| Full client endpoint probe | Only non-501 errors are the expected ones (admin 403 ×5, foreign-Origin 403, wrong password 401); 56 deferred 501s | identical |
| Access probe (draft / contact / collab as other + anonymous) | all denied | all denied |
| Admin round trip (report → queue → hide) | 401/403/200; queued; hidden from public and feed, owner still sees it | same |

The repair gate's 46 checks were the original 44 plus two poll checks: new polls are refused with a clear message, and existing polls return the legacy shape. The original 44 cover:
- access and the following leak;
- inbox, actions and repost;
- comments and the comments page;
- report;
- feed views and story validation;
- accounts, follow, followers and following;
- numeric ids, summary and origin;
- deferred 501s.

Browser (production build on SQLite, opened at `http://127.0.0.1:3457`, signed in as a throwaway account):

**`#live` request count.** `stream/status`:

| Phase | Calls |
|---|---|
| Before the fix | ~250/s |
| After: 40 s on `#live` | **10** total |
| Leaving for 12 s | **0** |
| Re-entering for 11 s | 4 (stage and chat at 0 s; chat at 5 and 10 s) |
| Leaving again for 8 s | **0** |

The 40 s window broke down as:
- chat: 0, 5, 10, 15, 20, 25, 30 and 35 s;
- stage: 0 and 30 s.

The page had 1 shell and 1 chat panel. `live/chat` was never called because the viewer was not entitled.

**Discover spotlight.** 1 request on entering.

**Smoke.** No 5xx anywhere.
- **Post detail:** shows "0 likes · 2 comments · 1 reposts" with no "undefined".
- **Writes:**
  - repost 200;
  - like 200;
  - comment 201, then shown via the comments page;
  - follow 200;
  - report 200.
- **Access:** the draft is denied to a non-owner.

**Deferred-UI crawl.** 24 pages, 71 unique link patterns.
- Visible deferred Social entry points: 0.
- Share sheet: only "Copy link" is visible; it uses the clipboard in the browser, with no API call.
- Story viewer: no reply form.

**Layout at 375, 768 and 1280 px.** On each of 12 pages: 0 horizontal overflow, 0 off-screen elements, 0 broken images, 0 visible deferred entry points and 0 hidden-but-visible elements. The pages were:
- discover, network, you, saved, access;
- social, post detail, person, profile, compose;
- record, live.

**Re-run after hiding the Production Cockpit entry points** (UI-only change):
- `tsc --noEmit` and `next build` pass; SQLite 46/46.
- **Admin crawl:** 20 pages and 70 link patterns, following `#studio` and `#admin/production` too. It found 0 visible Production entry points and 0 visible links to a 501. The only 501 was the documented silent story view receipt.
- **Non-admin check at 375 px:** on `#you`, `#network`, `#access`, `#watch`, `#live`, `#creators` and `#discover`, 0 visible Production entry points and 0 overflow.

Not covered:
- **Postgres in the browser:** there was no browser pass against Postgres; Postgres was covered by the API gates.
- **Safari/iOS:** not tested. `option{display:none}` is not honored there. The server-side poll refusal covers that case with a clear message.

## Changed files

Modified:
- `app/api/records/[rid]/action/route.ts`
- `app/api/records/[rid]/comments/route.ts`
- `app/api/social/feed/route.ts`
- `app/api/social/posts/route.ts` (legacy validation + poll refusal)
- `app/api/social/posts/[rid]/route.ts`
- `app/api/social/summary/route.ts`
- `db/schema.postgres.sql` (JSONB repair block)
- `docs/route-matrix.md` (8 rows → PASS)
- `lib/db.ts` (runtime schema now includes the 5 social tables already in `schema.postgres.sql`; Postgres json/int8 types)
- `lib/sir.ts`
- `proxy.ts`
- `public/index.html` (CSS hides, including the temporary Production Cockpit hide; `takeReturn`)
- `public/sandbox-ui.js` (Discover spotlight, Live chat, Society Live stage lifecycles)

New:
- `app/api/records/[rid]/report/route.ts`
- `app/api/social/accounts/[account]/route.ts`, plus `posts`, `highlights`, `follow`, `followers`, `following`
- `app/api/social/comments/[rid]/page/route.ts`
- `docs/audit-2026-12-13-social-host.md` (this report)

The disposable Postgres container and the test servers were removed after the gate.
