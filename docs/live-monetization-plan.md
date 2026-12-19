# Live monetization — architecture plan (Phase 1, for approval)

Date: 2026-12-15 · Branch: `integration/production-hub` · Status: **plan only, no code written yet**

Scope: a coin wallet, coin top-ups through Stripe, an owner-configurable gift catalog, TikTok-Live-style chat
and gifting on `/live`, and real-time earnings for the host in `/owner/control` and `/owner/cockpit`.

---

## 0. What the audit found

| Area | Today | What it means for this plan |
|---|---|---|
| Live page | `app/live/LiveRoom.tsx`: one client component; `DirectCameraViewer` (WebRTC, signaling polled every 1 s) and `HlsViewer` (hls.js). Stream state is polled every 30 s. A paper "Live conversation" card sits beside the player. Mobile (≤600 px) wraps the video in a branded frame PNG (`.framed`), with the video at `top 9.4% / height 85.2%`. Both players use native `controls`. | The overlay must sit inside the video window of that frame on mobile, and stay clear of the native control bar (bottom ~56 px). |
| Chat | `sir_live_chat_messages(id, user_id, body, created, hidden)`. `GET/POST /api/live/chat` (last 50, polled every 5 s, sign-in required to post, refused while offline). `GET/PATCH /api/owner/chat` for moderation. No rate limit. | Reused as is; we add slow-mode rate limiting and a faster shared feed. |
| Realtime | Polling only (`live_camera_signals` table + 1 s polls). No WebSocket/SSE/pub-sub. Vercel runs many instances, so in-memory state is not shared. | Keep polling; make it cheap (one shared, CDN-cacheable feed). Rate limits must live in the database, not in memory. |
| Database | `lib/db.ts`: SQLite locally (`node:sqlite`), Postgres in production (postgres.js). Schema strings for **both** live in `lib/db.ts` and run on first use (production migrates itself on cold start). `db/schema.postgres.sql` mirrors Postgres for `npm run db:migrate`. `dbTransaction()` gives atomic blocks on both engines (Postgres `BEGIN`, SQLite serialized `BEGIN/COMMIT`) with retry on serialization/deadlock. | New tables go into all three places. Booleans: `TRUE/FALSE` literals or `Boolean(v)` / `1/0` by engine. Money in integer cents, coins as integers. Use `UPDATE … RETURNING` (works on both engines) for atomic debits. |
| Existing money tables | `ledger(id, user_id, amount, reference UNIQUE, created)` exists in both schemas but **nothing writes to it**; `/api/dashboard` sums it as "balance". Old client (`public/index.html`) shows "Get your COOOINS!" with purchases disabled, and draft gift art: **COOOINS! (50 coins, proposed)**, **Diamond Brim (250, proposed)**, **The Crown (500, provisional)**. `society_tiers.price_id` hints at an older Stripe idea; no Stripe code, keys or SDK exist. | Build a new purpose-built ledger and leave the old `ledger` table untouched. Reuse the draft gift art and proposed prices as the starting catalog. |
| Auth | `currentUser()` (cookie session, `SameSite=Strict`). `requireOwner()` = admin flag or role admin/owner/producer. `proxy.ts` rejects cross-origin `POST/PUT/PATCH/DELETE` (requests with no `Origin`, like Stripe webhooks, pass). **The temporary auth bypass is on in production**: any visitor without a session is signed in as the shared `local-test-admin@sir.local` owner account. | Not touched. But see risk R1: real purchases must not land in a wallet every visitor shares. |
| Owner views | `/owner/control` → `OwnerControlClient` (polls `/api/owner/broadcast` every 4 s) + `OwnerControlDashboard` (Tailwind cards). `/owner/cockpit` → `ProductionCockpitClient` (`CockpitPanel` blocks in a 3-column grid, polls every 4 s). Go-live records the owner's email as `updated_by`. | Add one self-contained panel component to both pages without rearranging their existing grids. |
| Styling | Live page: CSS Modules + tokens in `app/sir-design.css` (`--rose`, `--citron`, `--paper`, `--ink`). Owner pages: Tailwind v4 + `lucide-react`. | Overlay in a CSS Module; owner panels in Tailwind. No new UI/animation libraries. |
| Next.js | 16.5.1, App Router route handlers, `export const dynamic = "force-dynamic"` everywhere. | Phase 2 reads `node_modules/next/dist/docs/` before writing handlers. |

---

## 1. Database and ledger

All tables are added to the SQLite and Postgres schema strings in `lib/db.ts` and appended to `db/schema.postgres.sql`.
Types below are Postgres; SQLite uses `INTEGER`/`TEXT` equivalents (booleans as `0/1`).

### Tables

```text
gift_catalog          id TEXT PK (slug) · name · coin_cost INT CHECK > 0 · tier ('low'|'mid'|'high')
                      asset_type ('unicode'|'svg'|'png'|'image'|'lottie') · asset_value (emoji, /gifts/x.svg or https URL)
                      fallback_emoji · animation ('trail'|'burst'|'banner') · sort_order · active BOOL · created · updated

coin_bundles          id TEXT PK · coins INT · bonus_coins INT · price_cents INT · currency ('usd') · active BOOL · sort_order

coin_wallets          user_id PK → users · balance BIGINT NOT NULL DEFAULT 0 CHECK (balance >= 0)
                      frozen BOOL · lifetime_purchased BIGINT · lifetime_spent BIGINT · updated

creator_balances      user_id PK → users · earned_coins BIGINT CHECK (>= 0) · lifetime_earned BIGINT · updated

coin_ledger           id PK · user_id (NULL = platform) · account ('wallet'|'earnings'|'platform')
  (append-only)       delta BIGINT (signed) · balance_after BIGINT · kind ('purchase'|'gift_send'|'gift_receive'|
                      'platform_fee'|'refund_reversal'|'adjustment') · idempotency_key TEXT UNIQUE NOT NULL
                      purchase_id · gift_event_id · broadcast_id · memo · created

coin_purchases        id PK · user_id · bundle_id · coins · price_cents · currency · broadcast_id (stream it was bought in)
                      provider 'stripe' · provider_session_id UNIQUE · provider_payment_intent · status
                      ('pending'|'paid'|'expired'|'refunded'|'disputed'|'review') · created · fulfilled_at

payment_webhook_events id TEXT PK (Stripe event id) · type · received        -- replay guard

live_broadcasts       id PK · host_user_id → users · title · mode · started_at · ended_at
                      open_slot TEXT UNIQUE  -- 'open' while live, NULL once closed: at most one open broadcast

live_gift_events      id PK · broadcast_id · sender_user_id · recipient_user_id · gift_id
                      gift_name / coin_cost / asset snapshot (catalog edits never rewrite history)
                      quantity INT (1–99) · coins_total · creator_coins · combo_id · combo_count
                      idempotency_key TEXT UNIQUE NOT NULL · created
```

Indexes: `live_gift_events(broadcast_id, id)`, `live_gift_events(sender_user_id, created)`,
`coin_ledger(user_id, account, id)`, `coin_purchases(user_id, created)`, `sir_live_chat_messages(user_id, created)`.

### Rules that keep the money correct

1. **Every balance change writes a ledger row in the same transaction.** `coin_wallets` / `creator_balances` are fast
   running totals; `coin_ledger` is the source of truth. A reconciliation check (`SUM(delta)` per user and account
   equals the stored balance) runs in the test script and is available to the owner panel.
2. **Append-only ledger.** A trigger on both engines rejects `UPDATE` and `DELETE` on `coin_ledger`. Corrections are new
   rows (`adjustment`, `refund_reversal`). The user reference has no cascade, so ledger history cannot be deleted by accident.
3. **Idempotency is enforced by unique keys, not by hoping clients behave.**
   - purchase credit: `purchase:{purchaseId}:credit`
   - gift send: `gift:{senderId}:{clientRequestId}` on the event, then `gift:{eventId}:debit` / `:earn` / `:fee` in the ledger
   - Stripe events: `payment_webhook_events.id`
4. **Atomic debit, no overselling.** Inside `dbTransaction()`:
   `UPDATE coin_wallets SET balance = balance - :cost … WHERE user_id = :me AND balance >= :cost AND frozen = FALSE RETURNING balance`.
   No row returned → "not enough coins" and the whole transaction rolls back. On Postgres the row lock serializes
   concurrent sends from one user; the `CHECK (balance >= 0)` is a second safety net.
5. **The server owns every price.** Clients send only ids and a quantity. Costs come from `gift_catalog` / `coin_bundles`.
6. Coins and cents are integers end to end (BIGINT already parses to `Number` in `lib/db.ts`).

### Revenue attribution

- **Broadcast sessions.** `runGoLive()` opens a `live_broadcasts` row (host = the owner who pressed Go Live, looked up
  by the email it already records); `endBroadcast()` and the camera-session clear close it. If a stream is already live
  when this ships, the first gift lazily opens a session (the `open_slot` unique key stops two requests opening two).
  A configurable "gift recipient" account in `network_settings` is the fallback host.
- **Per gift:** the sender's wallet is debited `coins_total`; the host's `creator_balances` is credited
  `creator_coins = floor(coins_total × share)`; any remainder is a `platform_fee` ledger row. Default share: **100%** (the
  host is SIR itself) — one setting changes it.
- **Per stream:** totals come from `live_gift_events WHERE broadcast_id = ?` (coins, gifts, unique gifters, top gifters).
  `coin_purchases.broadcast_id` also shows cash bought *during* that stream.
- Payouts to creators are **not** in scope (no payout rails exist); earnings are tracked and shown only.

---

## 2. Coin top-ups (Stripe)

**Provider: Stripe** (named in the task; also the Vercel Marketplace's only `payments` integration). **Hosted Stripe
Checkout** (redirect), not the embedded form, because:
- it needs no browser library (the constraint) — embedded checkout needs `@stripe/react-stripe-js`;
- the current Content-Security-Policy in `proxy.ts` stays unchanged (no `js.stripe.com` script or frame);
- card data never touches this app.

Server side uses the official `stripe` Node SDK (server-only; not a UI library) for Checkout Sessions and webhook
signature checks.

### Flow

```text
Viewer taps "Get Coins" → picks a bundle
  POST /api/coins/checkout {bundleId}                         (signed in, same-origin)
    → insert coin_purchases (pending, price from coin_bundles, current broadcast_id)
    → stripe.checkout.sessions.create({ mode:'payment', price_data from DB, metadata:{purchaseId,userId},
        client_reference_id, success_url:/live?coins=success&session_id={CHECKOUT_SESSION_ID}, cancel_url:/live?coins=cancel },
        { idempotencyKey: 'checkout:'+purchaseId })
    → returns {url}; the browser navigates to Stripe (fetch + location.assign, so CSP form-action is not involved)

Stripe → POST /api/coins/webhook (raw body; Stripe-Signature verified with STRIPE_WEBHOOK_SECRET; 5-min tolerance)
  checkout.session.completed / async_payment_succeeded (payment_status = 'paid')
    BEGIN
      insert payment_webhook_events (ON CONFLICT DO NOTHING → duplicate → 200, done)
      UPDATE coin_purchases SET status='paid' WHERE provider_session_id=? AND status IN ('pending','expired') RETURNING …
      check amount_total and currency equal the stored price (mismatch → status 'review', no credit)
      upsert coin_wallets balance += coins RETURNING balance
      insert coin_ledger 'purchase:{id}:credit'
    COMMIT   (any failure rolls back the replay guard too, so Stripe's retry processes it again)
  checkout.session.expired      → status 'expired'
  charge.refunded / charge.dispute.created → reversal row debiting what is left (never below 0), wallet frozen
                                             if coins were already spent; shown to the owner for review

Viewer lands back on /live?coins=success&session_id=…
  GET /api/coins/checkout/{sessionId}  (owner of that purchase only)
    → if still pending, retrieve the session from Stripe and run the SAME fulfil function (idempotent)
    → returns {status, balance}: the balance updates instantly even if the webhook is a few seconds late
```

Bundles (proposed, editable by the owner; Stripe's fixed fee makes very small bundles costly):

| Bundle | Coins | Price |
|---|---|---|
| Starter | 100 | $0.99 |
| Popular | 550 (500 + 50 bonus) | $4.99 |
| Fan | 1,150 (1,000 + 150 bonus) | $9.99 |
| Super fan | 3,000 (2,500 + 500 bonus) | $24.99 |
| Patron | 6,500 (5,000 + 1,500 bonus) | $49.99 |

New environment variables: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `COINS_ENABLED` (master switch; off → buy
buttons show "Coin purchases are not available yet" and the API answers 503, matching the app's existing
"no fake payments" stance). Added to `.env.example` without values.

---

## 3. Real-time chat and gift pipeline

### One shared room feed, polled

`GET /api/live/feed` returns the last ~40 visible chat messages and the last ~30 gift events of the current broadcast,
newest ids included, plus `{ isLive, broadcastId }`. It reads no cookies, so **every viewer gets the same response**.
In production it sends `Vercel-CDN-Cache-Control: max-age=1, stale-while-revalidate=1`, so hundreds of viewers cost
about one database read per second per region instead of hundreds. (The existing `Cache-Control: no-store` that
`proxy.ts` sets for browsers is left alone; the Vercel-specific header only governs the CDN. Verified after deploy,
since local dev has no CDN.)

Client cadence: every **1.5 s** while live and the tab is visible, 6 s when hidden, stopped when offline. The client
merges by id, so overlapping windows and out-of-order commits never duplicate or drop a row. Per-user data (wallet)
is a separate endpoint and never cached.

### Endpoints

| Method + path | Who | Does |
|---|---|---|
| `GET /api/gifts/catalog` | public | active gifts (CDN-cacheable 30 s) |
| `GET /api/coins/bundles` | public | active bundles + `purchasesEnabled` |
| `GET /api/wallet` | signed in | balance, frozen flag, last 20 ledger rows |
| `POST /api/coins/checkout` | signed in | start Stripe Checkout (above) |
| `GET /api/coins/checkout/[sessionId]` | buyer | confirm + instant balance |
| `POST /api/coins/webhook` | Stripe (signed) | fulfilment (above) |
| `GET /api/live/feed` | public | shared chat + gift feed |
| `POST /api/live/chat` | signed in | existing; adds slow-mode limits |
| `POST /api/live/gifts` | signed in | send a gift (below) |
| `GET /api/owner/monetization` | owner | stream totals, all-time, top gifters, recent gifts, chat incl. hidden, reconciliation |
| `GET/POST/PATCH /api/owner/gifts` · `/api/owner/coin-bundles` | owner | edit catalog and bundles |

### Sending a gift

`POST /api/live/gifts { giftId, quantity, comboId, clientRequestId }`:
1. signed in; broadcast live (else 409); gift active; quantity 1–99; sender is not the host (no self-gifting);
   `clientRequestId`/`comboId` are UUIDs;
2. rate limit (database-backed, works across instances): at most 8 send requests per user per 5 s;
3. one `dbTransaction()`: insert the event with its idempotency key (replay → return the original result, no second
   debit) → atomic wallet debit → ledger debit → host credit + ledger → optional platform-fee row;
4. returns `{ event, balance }`. Errors: 402 not enough coins (with `balance`), 409 offline, 429 slow down.

**Combos** happen in the browser: rapid taps on the same gift within 1.5 s share a `comboId` and are batched into one
request every ~350 ms (`quantity` = taps in that batch). The server stores the running `combo_count`, so every
viewer sees the same "x7". This cuts request volume for tap storms by roughly 5–10×.

### Chat rate limits

`writeLiveChat` gains database-backed slow mode: 1 message per 2 s and 10 per 30 s per user (counted from
`sir_live_chat_messages`), 429 with a retry hint. No exemption for owner accounts, because while the production auth
bypass is on every anonymous visitor is an owner. The 1–500 character rule stays.

Small fix included because the owner chat panel depends on it: `moderateLiveChat()` passes a JavaScript boolean,
which local SQLite rejects (same pitfall as commit `3e3999c`); it gets the engine-aware value.

---

## 4. TikTok-Live-style UI (no new libraries)

New files under `app/live/`: `LiveOverlay.tsx`, `GiftTray.tsx`, `CoinPurchaseModal.tsx`, `GiftAnimationLayer.tsx`,
`useLiveFeed.ts`, `LiveOverlay.module.css`. `LiveRoom.tsx` mounts them inside the existing `.playerShell`; the players
themselves are not changed.

```text
┌──────────────────────────── player (16:9, or the branded frame on phones) ───────────────────────────┐
│                          [ center-stage burst / banner for high-tier gifts ]                          │
│  ┌ pinned gift announcement ┐                                                     ↑ rising trails     │
│  │ 👑 @maya sent The Crown  │                                                     ↑ 🌹 x3             │
│  ├──────────────────────────┤                                                                         │
│  │ @dee   this is fire      │   semi-transparent, bottom-left, newest at bottom,                      │
│  │ @kay   🔥🔥              │   top edge fades out, never blocks taps (pointer-events: none)          │
│  │ 🌹 @lee sent Rose x5     │                                                                         │
│  └──────────────────────────┘  (kept above the native video control bar)                              │
└───────────────────────────────────────────────────────────────────────────────────────────────────────┘
 [ Say something…            ] [😂][🔥][👏][❤️]  [🌹 1]  [🎁 Gifts]   🪙 1,250
                                                   ▲ quick gift   ▲ opens the tray
```

- **Chat overlay:** last ~8 messages; gift rows inline in rose/citron; high-tier gifts pinned above the chat for 8 s.
  On phones it sits inside the video window of the branded frame (`top 9.4% / height 85.2%`). On desktop the existing
  paper chat card stays beside the player as the full scrollable history (it reads from the same feed); on phones,
  where there is no room, the overlay replaces it.
- **Input bar** (below the player, dark translucent): text input, four quick-emoji buttons (send as chat), a one-tap
  quick gift (cheapest active gift), the Gifts button and the balance. Signed-out viewers see "Sign in to chat and send
  gifts" linking to the existing account page (sign-in rules unchanged).
- **Gift tray:** slides up from the bottom of the player (`transform: translateY`), grid of gifts (art, name, cost),
  quantity stepper, Send, and a **Get Coins** button. Gifts the viewer cannot afford are dimmed and open the purchase
  modal instead.
- **Purchase modal:** bundle cards from `/api/coins/bundles`, "Secure checkout by Stripe", then redirect. On return the
  room shows "Coins added: +550" and the new balance. Keyboard-accessible dialog (focus trap, Escape closes).
- **Animation layer** (`pointer-events: none`, `contain: strict`; only `transform` and `opacity` animate, so the GPU does
  the work):
  - low tier → **rising trail**: 3–6 sprites float up from the gift button with a little sideways sway (random drift
    via CSS custom properties) and fade out;
  - rapid taps → **combo badge** that pops (`scale 1.4 → 1`) on every increment: x2, x3 … ;
  - mid tier → a larger sprite plus a slide-in label;
  - high tier → **center-stage burst** (sprite scales in with a radial ring of particles) plus a top banner
    "@user sent The Crown". High-tier gifts queue and play one at a time.
  - Limits: at most 40 sprites alive at once (extras are dropped, never queued forever); `prefers-reduced-motion` shows
    only the banner and chat row.
  - The sender sees their own animation immediately (optimistic); the feed echo is matched by `clientRequestId` and
    not played twice.
- **Assets:** `unicode` renders the emoji; `svg`/`png`/`image` render `<img>` (paths under `/public/gifts/` or https —
  already allowed by the CSP). **Lottie:** the catalog accepts Lottie assets, but playing Lottie needs a player library,
  which the constraint rules out; Lottie gifts therefore play their `fallback_emoji`/static art with the CSS effects
  until a player is approved.
- **Starting catalog** (editable): Rose 🌹 1 · Clap 👏 5 · Fire 🔥 10 · Heart Hands 🫶 25 · **COOOINS!** (existing art) 50 ·
  Mic 🎤 100 · **Diamond Brim** (existing art) 250 · **The Crown** (new SVG in the same style) 500. Tiers: low < 50,
  mid 50–249, high ≥ 250.

---

## 5. Owner and control views

One new component, `components/owner/LiveMonetizationPanel.tsx` (Tailwind, polls `/api/owner/monetization` every 3 s,
`compact` prop), shows:
- **This stream:** coins received, approx. value (coins × average paid price per coin), gifts sent, unique gifters, coins
  bought during the stream (cash);
- **All-time** earned coins and the host's balance;
- **Incoming gifts** (live list with sender, gift, quantity, combo) and **Top gifters**;
- **Live chat** including hidden messages, with Hide/Unhide (existing `PATCH /api/owner/chat`);
- a red flag if reconciliation ever fails or a purchase needs review.

Placement (existing grids are not rearranged):
- `/owner/control`: a new full-width "Live Monetization" section after the status cards.
- `/owner/cockpit`: a full-width `CockpitPanel` row above the infrastructure footer.
- New `/owner/gifts` page (and a "Gifts" link in `OwnerProductionSideMenu`): edit gifts and coin bundles, turn items
  on or off, preview animations.

---

## 6. Files

New: `lib/monetization/{wallet,catalog,gifts,broadcasts,stripe,rate-limit}.ts`; the API routes in section 3;
`app/live/{LiveOverlay,GiftTray,CoinPurchaseModal,GiftAnimationLayer}.tsx`, `app/live/useLiveFeed.ts`,
`app/live/LiveOverlay.module.css`; `components/owner/{LiveMonetizationPanel,GiftCatalogClient}.tsx`,
`app/owner/gifts/page.tsx`; `public/gifts/{coooins,diamond-brim,crown}.svg`; `scripts/test-monetization.mjs`.

Changed: `lib/db.ts` (schema, both engines), `db/schema.postgres.sql`, `lib/live/chat.ts` (rate limit, boolean fix),
`lib/live/broadcast.ts` (open/close broadcast session: about three lines), `app/live/LiveRoom.tsx` +
`LiveRoom.module.css`, `components/owner/OwnerControlDashboard.tsx`, `ProductionCockpitClient.tsx`,
`OwnerProductionSideMenu.tsx`, `package.json` (+ `stripe`), `.env.example`.

Not touched: login, sign-up, sessions, the auth bypass, the video players, go-live checks, the old `ledger` table.

---

## 7. Verification (Phase 2)

1. `npx tsc --noEmit`; ESLint on the changed files.
2. `scripts/test-monetization.mjs` against a throwaway SQLite file:
   - 20 concurrent gift sends on a wallet that can afford 7 → exactly 7 succeed and the balance is 0, never negative;
   - the same `clientRequestId` sent twice → one debit;
   - the same webhook event delivered 3 times → one credit; a bad signature → 400 and no credit;
   - amount mismatch → `review`, no credit; refund → reversal row;
   - ledger reconciliation holds after every step; `UPDATE`/`DELETE` on the ledger are rejected.
   The Postgres variant runs when a `DATABASE_URL` is supplied (none is set locally).
3. Local dev server in the browser pane: a second test viewer account, go live in camera mode, chat (and hit the slow
   mode), buy coins (Stripe **test mode** card `4242…`, or a locally signed test webhook if no Stripe keys yet), send
   low/high gifts and a combo, watch the owner panels update, edit the catalog. Phone and desktop sizes.
4. No commit, push or deploy unless asked.

---

## 8. Risks and decisions for the owner

- **R1 — production auth bypass.** While the bypass is on, every visitor on sirwilliamnetwork.live who is not signed in
  is the same shared owner account, so they would share one wallet. Plan: purchases and gift sends are refused for that
  shared test account, and `COINS_ENABLED` stays off in production until you decide. Login rules are not changed.
- **R2 — Stripe account.** Real keys are needed for checkout. Options: (a) add Stripe from the Vercel Marketplace, which
  creates a Stripe **test-mode sandbox** connected to the Vercel project (needs your OK; it creates an account resource
  and links this folder to the project), or (b) paste test keys from your own Stripe account into `.env.local`. Until
  then everything except the hop to Stripe can be built and tested.
- **R3 — production webhook.** After a deploy, a webhook endpoint `https://sirwilliamnetwork.live/api/coins/webhook` must
  be registered in Stripe and its secret added to Vercel. That is part of a future deploy, not this task.
- **R4 — polling load.** The shared CDN-cached feed keeps the database cost flat as viewers grow; true push (WebSockets)
  is possible on Vercel later but is outside "reuse the existing realtime pattern".
- **R5 — Lottie** plays as static art until a player library is approved.
- **Prices and share:** the bundle prices, gift prices and the 100% host share above are proposals; all are editable
  in `/owner/gifts` after launch.
