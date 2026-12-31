# CRSP Android app go-live: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Real customers can install the CRSP app from Google Play, sign up, order from the live shop, reset a password and delete their account.

**Architecture:** The app keeps talking only to the website's `/api/app/*`. The server part is fixed, tested and deployed first, so the app can be tried on a real phone against the live shop before anything goes to Google. App tables stay in the `mobile` schema, created and extended at run time, with no drizzle migration.

**Tech Stack:** Next.js 16.4.5, drizzle, PostgreSQL / PGlite in tests, vitest, Resend (email), Kotlin + Jetpack Compose.

**Spec:** `android/PLAN.md` (phases 4 and 6). Phase 5 (push notifications, birthday offer rule) is not part of this plan.

## Global Constraints

- Everything in `android/RULES.md` and `docs/PERFORMANCE.md`. In particular: no drizzle migration for app features; do not touch the till, kitchen, admin, printing, sync, `desktop/` or deploy scripts; the app never decides money; no secret in the app; no new heavy library.
- Existing `/api/app/*` fields are never changed or removed, only added to. The one exception is Task 2 step 5, allowed because the API has never been live and no app is installed outside this Mac.
- Release builds: https only, API URL `https://www.crspofficial.com`, application id `pk.crsp.app`, `targetSdk = 36` (Google Play's minimum since 31 August 2026).
- Never use `DATABASE_URL` from `.env.local`; run locally with `DATABASE_URL= POSTGRES_URL=`.
- Ask the owner before: committing their uncommitted work, pushing, deploying, or anything that costs money.
- The signing key and its passwords never enter git, the chat or a log.

## Review Focus

- The daily email limit is used up (100 a day on Resend's free plan): the customer sees "Could not send the email. Please try again.", and no account is lost. Test in Task 2.
- A customer deletes the account while an order is being cooked: the order stays in the till and kitchen. Test in Task 3.
- Somebody asks for a password reset for an email with no account: same answer as for a real one. Test in Task 3.
- A phone still signed in after a password reset elsewhere: it is signed out. Test in Task 3.
- The shop is closed when the order is sent: the app shows the shop's message and keeps the basket. Checked by hand in Task 7.

## What was found while planning

| Finding | Where | Task |
|---|---|---|
| The "Popular" tag and sorting never work: `popular:` sits inside a comment, so the server never sends it (0 of 52 items have it) | `src/app/api/app/menu/route.ts` | 1 |
| The attempt limit can be bypassed: it trusts the first `x-forwarded-for` value, which the caller can write | `src/lib/app-api/http.ts` | 1 |
| Somebody can sign up again with another person's unverified email and put their own password on it | `auth/register`, `auth/verify` | 2 |
| No forgot password, no account deletion (Google requires deletion in the app **and** on a web page) | – | 3, 4, 5 |
| `/privacy` does not exist on the live site | – | 4 |
| No release signing; the minified release build has never been run | `android/app/build.gradle.kts` | 6 |
| Not checked: whether the live database user may create the `mobile` schema | live server | 5 |

---

### Task 1: Fix and test the existing API

**Files:**
- Modify: `src/app/api/app/menu/route.ts`, `src/lib/app-api/http.ts`
- Create: `src/lib/app-api/app-api.test.ts`

**Interfaces:**
- Produces: the test file's setup (throw-away PGlite as in `src/mcp/auth.test.ts:12-52`: blank `DATABASE_URL`/`POSTGRES_URL`, `PGLITE_DIR` in a temp folder, `vi.mock("server-only")`) and `post(route, body, token?, headers?)`, used by Tasks 2 and 3.
- Produces: `resetLimits(): void` exported from `http.ts`, called in `afterEach`.

- [x] **Step 1: Ask the owner** to commit the existing app work (`android/`, `src/app/api/app/`, `src/lib/app-api/`, and the edits to `AGENTS.md`, `eslint.config.mjs`, `next.config.ts`, `tsconfig.json`, `src/lib/actions/orders.ts`) on a new branch `feat/android-app` from `main`. Leave `.claude/` out unless they say otherwise. Check with `git status` that no `local.properties`, `build/`, APK or keystore is staged; add `build-out/` to `android/.gitignore`.
- [x] **Step 2: Write failing tests**
  - `"menu says which items are popular"`: with `popularItemIds` mocked to return one seeded item's id, that item has `popular === true` and every other item has `popular === false`.
  - `"a made-up x-forwarded-for does not reset the limit"`: 10 wrong logins with `x-real-ip: 1.2.3.4` and a different `x-forwarded-for` each time return 401; the 11th returns 429.
- [x] **Step 3: Run** `npx vitest run src/lib/app-api` — both fail.
- [x] **Step 4: Fix.** In the menu route move `popular: popular.includes(i.id),` to its own line. In `rateLimit` use `x-real-ip` only, falling back to `"unknown"` (nginx always sets it: `deploy/vps-setup.sh:98`).
- [x] **Step 5: Add tests for what already exists:** the full path register → verify → login → order. Assert that the order is priced by the server (`total` equals the seeded item's price × quantity plus tax rules, taken from `public.orders`), that the same `clientId` twice makes one order, that `serviceType: "dine_in"` is saved as type `dine_in`, and that every route returns 404 when `CRSP_DESKTOP=1`.
- [x] **Step 6: Run** `npx vitest run src/lib/app-api` — all pass. Commit.

### Task 2: Safe sign-up and working email

**Files:**
- Modify: `src/lib/app-api/accounts.ts`, `src/app/api/app/auth/{register,verify}/route.ts`, `android/.../AppViewModel.kt`
- Test: `src/lib/app-api/app-api.test.ts`

**Interfaces:**
- Produces: `sendCode(email: string, purpose?: "verify" | "reset" | "delete"): Promise<{ devCode?: string }>`. Default `"verify"`. Subjects: "Your CRSP verification code", "Reset your CRSP password", "Delete your CRSP account".
- Produces: `POST auth/verify` takes `{ email, code, password }`.

- [x] **Step 1: Write failing tests**
  - `"signing up again with someone's email cannot plant a password"`: A registers, B registers the same email with another password, A enters the newest code with A's password → 400 "Please sign up again", and the account is still unverified.
  - `"email limit used up"`: `RESEND_API_KEY` and `MAIL_FROM` set, `fetch` stubbed to return 429 → register answers 502 "Could not send the email. Please try again.", and one minute later the same person can register again.
- [x] **Step 2: Run them** — they fail.
- [x] **Step 3: Implement.** `verify` compares `password` with the stored hash before it marks the account verified. The app keeps the password typed at sign-up or sign-in in memory only and sends it with the code; it is never written to preferences.
- [x] **Step 4: Run** `npx vitest run src/lib/app-api` — pass. Commit.
- [ ] **Step 5: Owner:** create a free account at resend.com (3,000 emails a month, at most 100 a day; Pro is $20 a month), add `crspofficial.com`, and add the DNS records Resend shows in GoDaddy (the domain's DNS is there). Wait for "Verified".
- [ ] **Step 6: Owner, on the server:** add `RESEND_API_KEY` and `MAIL_FROM="CRSP <noreply@crspofficial.com>"` to `/etc/crsp.env`. The key is typed on the server, never in chat.

### Task 3: Forgot password and delete account (server)

**Files:**
- Modify: `src/lib/app-api/accounts.ts`, `src/lib/app-api/http.ts`, `src/app/api/app/me/route.ts`, `src/app/api/app/orders/route.ts`
- Create: `src/app/api/app/auth/{forgot,reset}/route.ts`, `src/app/api/app/account/delete/{request/route.ts,route.ts}`
- Test: `src/lib/app-api/app-api.test.ts`

**Interfaces:**
- Produces: `currentAccount(req: Request): Promise<Account>` in `accounts.ts`; 401 "Please sign in again" when the token is bad, the account is gone or unverified, or the token's version is not the account's `token_version`. `me` and both `orders` handlers use it.
- Produces: `POST auth/forgot { email } → {}`, `POST auth/reset { email, code, password } → { token, user }`, `POST account/delete/request { email } → {}`, `POST account/delete { email, code } → {}`. In development without a mail provider the two request routes also return `devCode`.

- [x] **Step 1: Write failing tests**
  - `"reset sets the new password and signs out other phones"`: the old token gives 401 on `me`, the old password gives 401, the new one signs in.
  - `"forgot answers the same for an unknown email"`: status 200 and body `{}` for both, with a mail provider configured and `fetch` stubbed.
  - `"delete removes the account but not the order"`: after deletion `me` gives 401, `mobile.accounts` and `mobile.orders` have no row for it, and the row in `public.orders` is unchanged.
  - `"a reset code cannot delete an account"`: 400.
  - `"five wrong codes burn the code"` for reset and delete.
- [x] **Step 2: Run them** — they fail.
- [x] **Step 3: Implement.** In `ensureTables` add `alter table mobile.accounts add column if not exists token_version int` and `code_purpose text`. `takeCode` takes the purpose and requires it to match. Reset raises `token_version`; tokens carry it. (Changed from a date while building: two sign-ins in the same second could not be told apart.) Limits per 10 minutes: forgot 5, reset 20, delete request 5, delete 20.
- [x] **Step 4: Run** `npx vitest run src/lib/app-api` — pass. Commit.

### Task 4: Web pages Google needs

**Files:**
- Create: `src/app/privacy/page.tsx`, `src/app/delete-account/page.tsx`, `src/app/delete-account/form.tsx`
- Modify: `src/app/sitemap.ts` (add `/privacy` and `/delete-account`)

- [x] **Step 1: Write `/privacy`** in plain English, headed "CRSP app and website privacy policy". It states exactly what the code collects: name, email, phone, birthday, password (stored hashed), orders, delivery address, and location only when the customer shares it for a delivery. It says why; that order records are kept for accounts and tax after an account is deleted; that Resend sends the emails; how to delete (link); and contact by `SHOP_PHONE`. **Still open: the owner reads and approves the text before deploy.**
- [x] **Step 2: Write `/delete-account`**, headed "Delete your CRSP account": email → code → confirm, using the Task 3 routes. It names what is deleted (account, birthday, password, link to past orders) and what is kept (order records).
- [x] **Step 3: Check** both pages in the browser at 375 px and desktop width, delete a local test account through the page, and confirm that the home page and till are unchanged.
- [x] **Step 4: Run** `npm test` (server tests and performance rules), `npm run lint` and `npm run build` with a clean environment — no new problem. Commit.

### Task 5: Put the server part live

- [ ] **Step 1: Owner approves** the push to `main`.
- [ ] **Step 2: Owner checks on the server** that the database user may create a schema (read-only query): `select has_database_privilege(current_user, current_database(), 'CREATE')`. If it is false, stop and agree on a one-time `create schema mobile` by the database owner first.
- [ ] **Step 3: Owner runs** `bash /opt/crsp/deploy/update.sh`. If the new version does not answer, the script puts the old one back by itself.
- [ ] **Step 4: Check live:** `/api/version` shows the new commit; `/api/app/menu` 200 with `popular` present; `/api/app/me` without a token 401; `/privacy` and `/delete-account` 200; home and `/pin` 200; a till order still saves in under 1 second.
- [ ] **Step 5: Real email:** the owner registers with their own email through the app (Task 6 build) and the code arrives, not in spam.

### Task 6: Finish the app and build the release

**Files:**
- Modify: `android/app/build.gradle.kts`, `android/.../AppViewModel.kt`, `ui/AuthScreens.kt`, `ui/MainScreen.kt`, `ui/Home.kt`

- [ ] **Step 1: Forgot password:** a "Forgot password?" button on Sign in → email → code and new password → signed in. New `Screen.Forgot` and `Screen.Reset`.
- [ ] **Step 2: Delete account:** rows "Privacy policy" (opens the web page) and "Delete account" under Account, above "Sign out". Delete asks for confirmation, sends the code, takes the code, then signs out.
- [ ] **Step 3: Sample offer:** the "Birthday treat" card is still a sample. Remove it from the menu route's `offers` unless the owner has decided the real offer.
- [ ] **Step 4: Signing:** the owner creates the upload key with `keytool` on this Mac, stored outside the project, with a second copy somewhere safe. `build.gradle.kts` reads its path and passwords from `~/.gradle/gradle.properties` (`CRSP_KEYSTORE`, `CRSP_KEYSTORE_PASSWORD`, `CRSP_KEY_ALIAS`, `CRSP_KEY_PASSWORD`). Set `versionName = "1.0.0"`, `versionCode = 1`. A release build without `CRSP_API_URL` starting with `https://` fails with a clear message.
- [ ] **Step 5: Build** `./gradlew assembleRelease bundleRelease -PCRSP_API_URL=https://www.crspofficial.com` — both succeed. Confirm the package has no `usesCleartextTraffic` and no `10.0.2.2`.
- [ ] **Step 6: Run the release APK** (minified, never tried before) on the emulator: menu, photos, sign-up, forgot password, basket. Commit.

### Task 7: Test on a real phone with the shop

- [ ] **Step 1:** Install the release APK on the owner's phone, on mobile data, not the shop's Wi-Fi.
- [ ] **Step 2:** Tell the shop staff, then place one takeaway, one dine-in and one delivery order, each a cheap item. For each, check that the till rings, shows the right type, accepts it, and that the app changes from "Waiting for the shop…" to accepted.
- [ ] **Step 3:** Try: the shop closed, no internet, a sold-out item, and a delivery address outside the area. Each gives a clear message and keeps the basket.
- [ ] **Step 4:** Staff void the test orders in the till so that they are not in the sales reports.

### Task 8: Google Play

- [ ] **Step 1: Owner** opens a Google Play developer account (one-time fee, identity check). An **organization** account needs business papers; a **personal** account needs a closed test with at least 12 testers for 14 days in a row before the app can go public.
- [ ] **Step 2: Prepare for the listing:** 512×512 icon (exists), 1024×500 banner, at least 4 phone screenshots with real menu photos, short and full description. The owner approves them.
- [ ] **Step 3: Fill in the forms:** Data safety (from the `/privacy` text; deletion link `https://www.crspofficial.com/delete-account`), content rating, target audience, privacy link, and a review login for Google (an account made for this in the app). Tell the staff that an order from that name is to be rejected.
- [ ] **Step 4: Upload** the `.aab` to closed testing, invite about 15 testers so that 12 remain, and fix what they report.
- [ ] **Step 5: Owner** asks for production access and publishes, first to 20% of users.

## Going back

- Server: `update.sh` restores the old build by itself when the new one fails. Later, revert the commit and run `update.sh` again. The `mobile` tables can stay: nothing else reads them.
- App: in an emergency, stop website orders in Admin settings; the app then shows the shop as closed.
