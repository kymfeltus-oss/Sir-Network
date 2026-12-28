# The Platform Administrator

One account is in charge of the platform: `PLATFORM_ADMIN_USER_ID`, a server setting holding its account id. No role,
flag or screen can grant, change or remove it. `lib/platform-admin.ts` is the only place that decides.

| Platform Administrator only, with a two-step code | Production staff (owner, admin) |
|---|---|
| Coin sales, wallet holds, revenue, Society billing | Broadcasting, guests, chat, graphics, recordings |
| Member and report exports (each one is logged) | Live Hub videos, polls, launch page, Society content |
| Audit log, suspensions, founder setting | Reported posts, comments and live chat (each decision is logged) |
| Street Committee Desk, reported direct messages | Audience analytics; Society member names and levels |

A producer has the production tools only, as before. Broadcasting never asks for a platform code.

New platform routes start with `requirePlatformAdmin(request)`. A route that shows staff part of something asks
`platformStatus(request, user)` and leaves the rest out of the answer. Hiding a button is never the protection.

## Two-step sign-in

`/platform/security` sets up an authenticator app and gives ten recovery codes, once. That takes the password and a fresh
code sent to the account's verified email address: a signed-in browser or the password alone cannot do it. A code opens the platform tools in
one browser for four hours. Signing out, a new password or a new authenticator ends that.

Lost phone: enter a recovery code, then choose Replace authenticator.
Lost phone and codes: `node scripts/reset-platform-two-step.mjs` shows the account; `--apply` resets it. It needs
`DATABASE_URL` and `PLATFORM_ADMIN_USER_ID`, signs the account out everywhere and is logged.

## Handing the platform over

1. The new administrator needs an account. For the admin and production screens as well, give it the owner role with
   `OWNER_EMAIL=… node scripts/promote-owner.mjs`.
2. Change `PLATFORM_ADMIN_USER_ID` to its id and redeploy. The previous administrator loses the platform tools then.
3. The new administrator opens `/platform/security` and sets up their own authenticator.
4. If the previous one should not stay staff: `node scripts/remove-elevated-access.mjs --user ID --handle NAME`, then
   the same with `--apply`.

Hosting, database and payment accounts are handed over separately, in those services.

Test it with `npm run test:platform`.
