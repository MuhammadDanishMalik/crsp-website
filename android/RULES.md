# Rules: what the app work must NOT touch
1. **No drizzle migration for app features.** App tables live in the `mobile` schema (`src/lib/app-api/accounts.ts`).
   A migration in `drizzle/` stops the shop PC from syncing until it is updated.
2. **Do not change the till**: `src/app/(pos)`, kitchen, admin, printing, sync, `desktop/`, deploy scripts. `docs/PERFORMANCE.md` still applies.
3. **The app never decides money.** Prices, discounts and delivery charges come from the server (`placeWebsiteOrder`). The basket total is an estimate.
4. **Never connect the app to the database** and never put a password, key or secret in the app.
5. **No order history or points by phone number alone**: anyone can type a number.
6. A verification code is returned to the app only in development without a mail provider. Never in production.
7. Release builds use https only. Plain http is allowed in `src/debug/` alone.
8. Do not change existing `/api/app/*` fields or remove them: installed apps keep calling them. Add new ones.
9. No new heavy library without a reason written in the pull request.
10. Sample content is labelled "Sample" in the app until it is real.
