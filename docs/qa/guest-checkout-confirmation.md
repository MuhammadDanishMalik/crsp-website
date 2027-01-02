# QA: guest website checkout confirmation (2 January 2027)

Reported: some customers ordering on the website without signing in see no confirmation.

**State:** local, uncommitted change on `feat/android-app` (base `a6f1de6`). Not committed, pushed or deployed.
**Not yet verified in a browser.** No screenshots exist (see "Not verified").

## Which code
- Website page `src/app/page.tsx` → `src/components/site/site-home.tsx` → `placeWebsiteOrder` (`src/lib/actions/orders.ts`).
- The website has **no customer login**, so every website order is a guest order. Signed-in ordering exists only in the Android app API (`/api/app/orders`), which calls the same function.
- The live site auto-deploys `origin/main` (`deploy/auto-update.sh`). By the locally stored `origin/main` (`f32a716`, not re-fetched) the checkout files match this branch; `orders.ts` differs only in the app's dine-in lines.

## Root cause (from reading the code; not reproduced on a customer's phone)
1. `submit` had no `try/catch`. A dropped connection, a timeout, a 502 during a restart, or a server action whose ID changed with a deploy left the button on "Placing order…" with no message.
2. The confirmation lived only in memory and closed on a tap outside it. Cash orders left no way to check after a reload.
3. The order id was made when the checkout window opened, so closing it and trying again could create a second order.
4. On the server, the "ordering closed" and "3 orders waiting" rules ran before the retry check, and a twin request hit the primary key and was told it failed, although the order was saved.

## What changed
| File | Change |
|---|---|
| `src/lib/website/guest-order.ts` (new) | id stored before sending and reused; 25 s limit; lost answers looked up; outcomes: received / rejected / unknown; double tap sends once |
| `src/app/api/website-order/route.ts` (new) | place the order over a fixed address (survives deploys); JSON only |
| `src/app/api/website-order/status/route.ts` (new) | the customer's order by its random id; "could not look" is never "not found" |
| `src/lib/queries/website-receipt.ts` (new) | receipt: number, items, totals, status, payment. No name, phone, address, location or note; website orders only |
| `src/components/site/order-confirmation.tsx` (new) | "Order received" screen and "Your order" bar |
| `src/components/site/site-home.tsx` | uses the above; pending, "Your order was not placed" and "Not confirmed yet" states; recovers after reload |
| `src/lib/actions/orders.ts` | saved order answered first on retry, and after an error |
| `src/lib/actions/website-payment.ts` | old `trackWebsiteOrder` removed (replaced) |

No database migration. No new dependency.

Payment wording: cash orders say "Not paid yet"; bank transfers say "being checked / not confirmed yet" until staff confirm.

Notifications: none are configured for guest order contact (the only sender is used for owner reports and app account codes), so none were added or sent.

## Tests and evidence
Command: `npx vitest run`. Databases are in memory or throwaway; tests blank `DATABASE_URL`.

- Before the change: 26 files passed, 2 skipped; **201 tests passed, 43 skipped**.
- After: 28 files passed, 2 skipped; **224 tests passed, 43 skipped**. (The last edit after that run added one space in `site-home.tsx`.)

`src/lib/website/guest-order.test.ts` (15, real order code and route handlers, simulated network):
success with number and summary; order listed by the staff "Website" tab query; receipt holds no personal data; unknown/bad ids and counter orders refused; lost answer; lost answer plus failed check then retry after reload; changed basket; offline, timeout, 502; rejected; double tap; two simultaneous requests; retry after closing or the 3-order limit; non-JSON post refused; accept and reject by staff; browser storage blocked.

`src/lib/website/order-confirmation.test.ts` (8, HTML rendered on the server): wording for received, payment checking/confirmed, rejected, cancelled, accepted, complete, missing receipt, changed basket; website page still renders.

Regression: existing app-order API tests and POS cash tests pass.

## Not verified
The session's permission check refused the local server, type-check and lint.

- **Real browser, mobile and desktop layout, screenshots.** None.
- **Tapping through the checkout**: the pending, rejected and "Not confirmed yet" panels, reload recovery and the bar are not exercised as UI. Only the logic under them is tested.
- `npm run typecheck`, `eslint`, `next build`.
- Real Postgres (tests use PGlite), real mobile data, old Android phones.
- The till screen itself (only the query behind its "Website" tab).
- Bank transfer with a screenshot from start to finish.

## Before merging (merging to `main` deploys within minutes)
1. `npm run typecheck`
2. Run a local copy on a throwaway database. The blank values matter: `.env.local` holds a real `DATABASE_URL`.
   ```
   DATABASE_URL= POSTGRES_URL= AI_API_KEY= WEATHER_API_KEY= ADMIN_EMAIL=qa@example.test ADMIN_PASSWORD=qa-only-password PGLITE_DIR=.data/qa/pglite CRSP_DATA_DIR=.data/qa npx next dev -p 3055
   ```
   Sign in at `/login`, turn on website orders in Admin → Settings, then order at `/` with a made-up phone number.
3. Check at phone width (360 px) and desktop: success; DevTools "Offline" before tapping Place order; reload during a slow send; accept and reject from the till's Website tab.

## Noticed, not changed
- **`npm run test:e2e` is unsafe on this Mac:** `playwright.config.ts` does not blank `DATABASE_URL`, so it would use the database in `.env.local`.
- The shop PC app does not receive website orders through sync (`website_orders` is never pushed, and only customers come back). Staff need the website's own till screen for them.
- If an answer is lost and the customer changes only the address before retrying, they are shown the saved order with the first address. The screen does not display addresses.
- A tab opened before a deploy keeps the old checkout until it is reloaded.

## Dot independent QA (2 Jan 2027, ~14:54 PKT)
- `npm run typecheck` passed; focused new Vitest files 23/23 passed; `next build` completed locally.
- Chrome at 390×844 and 1440×900, isolated PGlite in /tmp; real database URLs, mail, sync and external API tokens blanked, all non-local browser requests blocked. Using a local admin test account, enabled website orders only in the disposable database. Actual guest checkout sent two local COD orders, received HTTP 200 with references, showed “Order received”, correct item/total and “Not paid yet”. Reload displayed the order bar, View reopened the same reference. Staff POS /orders showed both local references (CR0891, CR0951).
- Browser simulated network failure before first POST delivery: displayed “Not confirmed yet” without a success heading. Retry reused exactly the same request ID and succeeded (CR0119). The 23 focused tests include saved-response loss, simultaneous retries, privacy and staff query.
- Visually inspected stable mobile and desktop confirms; screenshots in docs/qa/guest-checkout-screens. Actual real-phone, production backend, bank-transfer full UI and physical till sync remain unverified. No live orders, communication, deployment or push made.

## Shop handoff release gate (2 Jan 2027, 15:23 PKT)
- Re-read the current checkout's sync code. The ordinary `pushAll()` path pushes changed shop rows to cloud and receives only new customers/customer addresses. `website_orders` is explicitly excluded from the shop push. This does not establish an outage or rule out another live bridge; it means the isolated POS test does not establish what the actual shift sees on its installed till.
- Re-ran the current guest-order and order-confirmation suites with an in-memory database and external service variables blank: **26/26 pass**, including staff acceptance/rejection, accepted COD remains unpaid, updated delivery charge and collection amount, and reopen-after-acceptance. Other local edits were already present; no source changes or build/deploy were made during this check.
- Before any rollout, identify the POS URL/device actually monitored by the shift for new website orders. In an isolated staging copy with the same cloud/local split, record the branch/build, receipt number/time, staff queue visibility/time, one acceptance, one kitchen ticket/display entry and one delivery-board row, and the customer receipt after reload. Verify the staff fallback for a temporarily offline local till (hosted queue if that is the agreed workflow). Do not use a real order, printer, message or payment during testing.
- For a sandbox prepaid order, the receipt must say payment checking or not confirmed until staff independently verify funds. The existing accept action confirms a pending website prepayment and sends the order to kitchen/delivery, so staff must verify funds before accepting. Received is not accepted, paid, or dispatched. Do not accept or print twice.
- Actual monitored staff device, hosted-to-shop bridge and physical kitchen/delivery handoff remain **unverified**. Keep rollout gated on this evidence; if staff use the hosted queue, verify it is watched rather than adding another customer messaging service as a workaround.

## Second round (2 Jan 2027, ~15:30 PKT): pending → confirmed page, Rs 200 beyond 5 km, editable charge
This section is newer than everything above it ("Not verified" above is partly out of date). Still local and uncommitted.

**What the customer sees now**
- Waiting: "Your order is pending confirmation", a moving rider, "We will contact you in about 15 to 20 minutes".
- When staff accept, the open page changes by itself (asked every 15 s) to "Your order has been confirmed" with a paper-style receipt. A refresh shows the order page again until the customer presses Done; after that the "Your order" bar stays.
- Rejected and cancelled orders never look like a success.

**Delivery charge**
- Up to 5 km: unchanged (Rs 100 under Rs 1000, free from Rs 1000). Beyond 5 km, up to 10 km: Rs 200 in total, whatever the order is worth. This replaces "Rs 30 per extra km". Changeable in Admin → Settings → Website delivery area. A saved Rs-per-km value is ignored from now on.
- The server function is shared, so Android app orders beyond 5 km are charged the same.
- POS: the charge of a saved delivery order can be changed (0 to Rs 500) in "Edit items / delivery charge": Website tab (also before accepting) and Orders. Bill, cash to collect and the customer's page follow. The existing rule stays: staff without the "edit printed order" right need a manager PIN. A bank-transfer order must be checked and accepted first.

**Tests**
- `npm test`: 227 passed, 43 skipped. `tsc` clean. `next build` passes. ESLint: no new kind of error; the 4 errors are the "setState in effect" and `<a>` patterns these files already had.
- Chromium on a production build, from a copy of the project without any `.env` file, throwaway database, all outside addresses blocked: guest order 6 km → refresh → POS edits 200 to 150 → accept → page confirms (13 s) → refresh → Done → bar, 3 runs of 3; desktop accept and reject; offline, then saved-but-answer-lost, then retry = one order; 12 km refused; 360 px has no sideways overflow; signed-in staff can order; counter cash sale.
- On the dev server with several browsers at once this journey sometimes timed out while it was compiling (machine load 13.7 on 8 cores). It did not happen on the production build.
- `scripts/perf-check.mjs` on the local server: 2,107 elements, 0 idle requests in 50 s, no freezes.

**Still not verified:** a real phone, real Postgres, the production site, bank transfer from start to finish in a browser, a real receipt printer, the Windows shop app.

Screenshots of this round start with `v2-`.
