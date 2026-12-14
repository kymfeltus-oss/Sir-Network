# SIR. NETWORK / Culture in Motion

## Next.js migration

The production boot path is now implemented in the Next.js 16 App Router. Run `npm install`, then `npm run dev` for local development or `npm run build && npm run start` for a production-like check. `server.py` remains the behavioral reference during migration.

Production requires `DATABASE_URL` for PostgreSQL; the local SQLite fallback is never used on Vercel. Apply the reviewed schema with `npm run db:migrate`. The SQLite export helper only inventories data and remains blocked until an operator authorizes the mapping. See [`docs/route-matrix.md`](docs/route-matrix.md) for migrated and explicitly deferred API routes.

## Working mobile-first web application — initial implementation, not cleared for public launch
The single HTML client is in `public/index.html`. It uses the included Python/FastAPI server and SQLite database; opening the HTML directly is not a supported way to operate real accounts or transactions. No test accounts, fake balances, fictional creators, simulated payments or test content are seeded. The founder artwork and campaign banner are approved brand references; they are not evidence of a live service.

## Windows launch
1. Extract this archive to a project directory. Install Python 3.11 or newer if needed.
2. Open PowerShell in the extracted SIR_Network_Application folder.
3. Run `powershell -NoProfile -ExecutionPolicy Bypass -File .\Start-SIR.ps1`.
4. Open `http://127.0.0.1:8080` in Chrome or Edge. Register your own account and create a creator channel. Data persists in `data/sir.sqlite3`.
5. To grant an administrator role, register the administrator account first, stop the server if desired, then from the same directory run `.\.venv\Scripts\python.exe server.py --grant-admin YOUR_REGISTERED_EMAIL`. Sign in again. Only an operator with local server access can grant this role; there is no default administrator password.
6. Stop the server using Ctrl+C. Do not delete the data directory if you want to retain accounts and content.

Manual launch: `python -m venv .venv`; `.\.venv\Scripts\python.exe -m pip install -r requirements.txt`; `.\.venv\Scripts\python.exe server.py`.
Linux/macOS: `python3 -m venv .venv && .venv/bin/python -m pip install -r requirements.txt && .venv/bin/python server.py`.

## Implemented with persistent database records
- Registration, password hashing, cookie sessions, login/logout, profile/preferences, creator channels and brand profiles.
- Public discovery and search, follow/unfollow, following feed, social posts, articles, draft/published state, comments, likes, bookmarks, creator channel pages, member-only access enforcement.
- Broadcast listings with creator-supplied HTTPS video playback source and database-backed chat polling; local camera/mic preflight only. No simulated transmission or fake viewer counts.
- Events and RSVP/cancellation, giving campaign listings, product listings, membership tier listings, wallet ledger readout (zero until legitimately funded), consent-filtered CRM export, collaboration proposals and acceptance/decline, sponsorship campaign listings, actual counts of records/follows/likes.
- Reports, blocking, administrator moderation and audit records. No open admin registration.
- Original network palette, responsive editorial layout, bottom navigation and separate founder identity; two original artwork assets included. COOOINS! and Diamond Brim concepts; Crown provisional; SIR Icon removed. Gift illustrations are preliminary SVG artwork; gift transactions disabled. Proposed prices not activated.

## Important limitations / public launch gates
This is a working application foundation, not a completed 25-page-plan implementation and not a production-ready native app. It has not been deployed or validated on real iOS/Android devices. Browser navigation to the local server was blocked in the execution environment; browser journey validation did not complete. The API integration test passed and JavaScript syntax was checked. No throughput/scale, penetration, accessibility, payment, camera or real streaming acceptance testing completed. SQLite is suitable for this local single-server build, not an assurance of scale or no bottlenecks. Choose and validate managed PostgreSQL, object storage/CDN, background workers, caching, production real-time service, backups and observability before public load. The client uses system sans-serif pending licensed font asset verification; final logo vector and gift artwork not delivered.

Unimplemented / disconnected: email verification and recovery, MFA, account deletion and complete privacy controls, upload/transcoding/media rights and protected playback tokens, managed broadcast ingest/multi-guest studio/RTMP/stream health/replay production, notifications and push delivery, recommendation/ranking, short-form video/community/messages, automated SEO pages, rich newsroom/versioning/newsletters/podcasts, verified billing/webhooks/payouts/refunds/entitlements/coin purchases/gift allocations, donation processing and charity validation, shopping checkout and order fulfillment, contracts/invoices/campaign deliverables, external social and AI connectors, fully featured network administration. Paid content metadata is restricted by the API, but external media links are not protected by this server; do not use external URLs for confidential content. External media providers may log viewer IPs. No billing, payout or admin financial mutation endpoint is provided; do not insert credits manually in production. No app-store submission or live public deployment was performed.

Before launch: secure the public origin with HTTPS, set `SIR_ORIGIN` to the exact origin and `SIR_SECURE_COOKIE=1`, use a trusted reverse proxy and production service supervision, set resource limits, external rate limits and monitoring, restrict administrative access, commission independent security/privacy review, implement account verification/recovery/MFA, establish legal policies and moderation processes, verify payment and video providers, test multi-user media/financial flows, and run load and device testing. Do not expose this local installation publicly as-is.

## Test
Install `requirements-test.txt` in the virtual environment and run `python -m pytest -q tests/test_app.py` using that environment. The test uses an isolated temporary database. JavaScript syntax validation was run with `node --check` on the extracted script. Tests cover registration, session, profile, follows, posting, draft/member restrictions, cross-owner write rejection, comments, likes, bookmarks, RSVP, CRM isolation and consent, collaboration, brand campaign, moderation and anti-republication, zero ledger, logout/login, request origin and unsafe URL rejection. Tests do not establish launch certification.

## Source of truth
Based on the approved SIR Culture in Motion Brand Guidelines and SIR Network Mobile Master Plan. Implementation choices: Python/FastAPI + SQLite and a single HTML client for this first executable delivery, rather than the future native-capable mobile architecture. Commercial services remain unavailable rather than simulated.
