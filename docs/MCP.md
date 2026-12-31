# MCP server: ask Claude about the business

`https://www.crspofficial.com/api/mcp` lets the owner connect Claude to this app and ask questions about sales, orders, stock and so on.
It reads, and it can make changes where the person allowed that. No language model runs in it, and it has nothing to do with the assistant inside the admin panel.

## Connect Claude

1. In Claude open **Settings → Connectors → Add custom connector**.
2. Paste `https://www.crspofficial.com/api/mcp` and press **Add**, then **Connect**. Leave client ID and secret empty.
3. The CRSP page opens. Sign in with your **admin e-mail and password** (not a till PIN) and press **Sign in and allow**. Leave the tick for changes on if Claude should also change things.
4. In a chat, switch the connector on and ask: *What were my sales this month?*

Claude Code: `claude mcp add --transport http crsp https://www.crspofficial.com/api/mcp`, then `/mcp` to sign in.

Only accounts with both permissions `dashboard.view` and `money.view` can connect. Claude sees what that person may see in the app, in their branches, and nothing else.

## Changes

Always in two steps, so nothing is saved by surprise:
1. A `prepare_…` tool checks the change and saves nothing. Claude shows what will change, with warnings.
2. `apply_change` saves it. It is the only tool marked as changing data, so Claude asks for **Allow** and shows the text of the change next to it. The server compares that text with what was prepared. Do not choose *Always allow* for it: that takes this last check away.

| Part | What can be changed |
|---|---|
| Menu | price, new item or category, rename or move, show or hide, sold out |
| Stock | count, opening stock, wastage, new ingredient, recipe, cost price |
| Money records | expense (add, delete, new category), supplier's bill, payment to a supplier, bank deposit, sadqa |
| People | customer (new, note, points), attendance, weekly schedule, advance / deduction / bonus, supplier |
| Orders | cancel an order, remove test records (`list_test_records` finds them) |
| Settings | online orders and hours, popular items, payment methods, receipt text, social links, loyalty rules |

**Never from Claude:** passwords, PINs, staff accounts, roles, refunds, tax rules, branches, database access. That stays in the admin panel. The "payments" above are records; no money moves.

- A change needs the same permission as its page in the app, runs the app's own action and stands in the activity log under the person's name. A prepared change is valid for 30 minutes and once.
- On or off for a connection at any time: `/mcp/connections`, **Allow changes** / **Switch changes off**. Connections made before version 2 only read until this is switched on. Open a new chat afterwards; if Claude still does not know the new tools, disconnect and connect again.
- **The shop PC is the master copy.** Changes are made on the website. They do not travel to the till, and the next sync can overwrite them. Where a sync key is set, each prepared change says so: make menu, price and stock changes on the shop PC as well.

## Disconnect

- Open `https://www.crspofficial.com/mcp/connections` (sign in to the admin panel first) and press **Disconnect**. The next question is refused.
- A connection also ends when the person changes the password, is switched off, or loses one of the two permissions; after 30 days without use; and after one year.
- To stop it for everybody: take `MCP_PUBLIC_URL` out of `/etc/crsp.env` and run `systemctl restart crsp`.

## Tools

| Tool | Needs | Ask for example |
|---|---|---|
| `get_business_overview` | dashboard.view, money.view | How was today? What were my sales this month? |
| `get_sales_report` | report.sales, money.view (cashier: report.staff) | Sales per day last week. Best products in November. Card or cash? |
| `get_profit_report` | report.financial, money.view | Did I make a profit in November? |
| `list_data_types` | none | What can you see? |
| `search_records` | per type | Find the customer Ahmed. |
| `list_orders`, `get_order` | money.view | Cancelled orders this week. What was in that order? |
| `list_customers`, `get_customer` | customer.view, money.view | My ten best customers. Who stopped coming? |
| `list_products`, `get_product` | menu.view (recipe: inventory.recipes) | What does the Zinger cost? |
| `list_staff`, `get_staff_member` | staff.view (attendance: attendance.manage, salary: staff.salary_view) | How many days did Ali work this month? |
| `list_shifts` | report.staff | Which shifts were short of cash? |
| `list_inventory`, `get_inventory_item` | inventory.view | What do I have to order? |
| `list_suppliers`, `get_supplier` | purchasing.manage | Whom do I owe money? |
| `list_purchases`, `get_purchase` | purchasing.manage | Purchases of last month. |
| `list_expenses` | expense.create, money.view | What did I spend on gas? |
| `list_deliveries` | delivery.assign, money.view | How long do deliveries take? |
| `get_recent_activity` | audit.view | Who cancelled orders today? |

**Good to know about the numbers**
- *Sales* is the dashboard's number: all orders except cancelled and held ones, tax included, before refunds.
- The shop PC sends its orders to the website every two hours or so. `latest_order_at` in an answer says how fresh the numbers are.
- Lists give 25 rows (at most 100) with the full count. Totals are always calculated in the database.

**Never in an answer:** passwords, PINs, ID card numbers, full phone numbers (customers: last 3 digits), addresses, notes on orders and customers, card and payment references, before/after values of the activity log.

## Put it on the server

Nothing runs until these steps are done: without the settings every address answers 404. It is always off in the shop's Windows app.

1. Publish the code as usual (`deploy/update.sh`). There is **no** database migration, so the shop PC keeps syncing.
2. Once, as root on the server:
   ```bash
   bash /opt/crsp/deploy/mcp-setup.sh https://www.crspofficial.com
   ```
   It creates the read-only database user, writes the three settings to `/etc/crsp.env` (a copy of the old file stays beside it as `/etc/crsp.env.before-mcp`), restarts the site and checks the answer. It needs Node.js 22.1 or newer and stops with a message when the server has an older one.
3. Check from outside: `curl -i -X POST https://www.crspofficial.com/api/mcp` must say `401` with a `www-authenticate` line.

| Setting | What |
|---|---|
| `MCP_PUBLIC_URL` | Public address without a slash at the end. Exactly the one people paste in Claude (with www). |
| `MCP_SIGNING_KEY` | Signs the tokens (`node scripts/mcp-key.mjs`). A new key disconnects everybody. |
| `MCP_DATABASE_URL` | The read-only user. Required in production. |
| `MCP_DEV_TOKEN` | Development only, see below. A production build does not contain the code that reads it. |
| `MCP_ALLOW_LOCAL_HTTP` | `1` allows `http://localhost` with a production build, for testing on your own computer. |

The module keeps its own three tables in the Postgres schema `mcp` (connections, sign-in state, call log). They are made at first use and are not part of the shop sync. Tokens are stored as hashes.
The log `mcp.tool_calls` has who, which tool, when, how long and whether it worked, never the question or the answer, for 180 days:
```sql
select at, tool, ms, ok, error_code from mcp.tool_calls order by at desc limit 50;
```

## Test it on your computer

```bash
npx vitest run src/mcp
```
To try it by hand, put `MCP_PUBLIC_URL=http://localhost:3000`, a key and an `MCP_DEV_TOKEN` of 32+ characters in the environment, **empty `DATABASE_URL`** so the local database is used, run `npm run dev`, and then:
```bash
npx @modelcontextprotocol/inspector --cli http://localhost:3000/api/mcp --transport http --header "Authorization: Bearer YOUR_DEV_TOKEN" --method tools/list
```

## When something does not work

| What you see | Reason and cure |
|---|---|
| 404 at `/api/mcp` | It is off. `journalctl -u crsp \| grep "\[mcp\] off"` names the missing setting. |
| 401 with a `www-authenticate` line | Normal without a sign-in. In Claude: disconnect the connector and connect again. |
| 401 again and again after signing in | `MCP_PUBLIC_URL` is not exactly the address typed in Claude. Compare it with `resource` in `/.well-known/oauth-protected-resource/api/mcp`. |
| Claude says it can only read | Changes are off for this connection: switch them on at `/mcp/connections`, then open a new chat. |
| "It is not certain whether this was saved" | The site did not answer itself on `127.0.0.1` (`journalctl -u crsp \| grep "\[mcp\] decide"`). Look at the data before trying again. |
| 403 `insufficient_scope` | An old token. Connect again. |
| Claude cannot reach the server, or no sign-in page | Use the **www** address exactly: the plain domain is a different address for the sign-in. A firewall must let `160.79.104.0/21` and `153.61.208.0/20` in. `/.well-known/` and `/api/` must reach the app. |
| "Could not connect: … client" on the CRSP page | The server fetches Claude's own description from `claude.ai`: outgoing https must work. |
| "This sign-in page has expired" | The page was open more than 15 minutes, or cookies are blocked. Start again from Claude. |
| "Wrong e-mail or password" with the right ones | Use the admin e-mail, not a PIN. After 5 wrong tries wait 15 minutes. |
| "This account may not see the business totals" | The role lacks `dashboard.view` or `money.view`. |
| It asks to connect again by itself | Password changed, person switched off, 30 days without use, or an old backup of the database was put back. |
| Everything is empty or 0, without an error | Row level security hides the rows from the read-only user. Run `mcp-setup.sh` again. |
| "Something went wrong while reading the data" | `journalctl -u crsp \| grep "\[mcp\]"`. *permission denied* means a new column: run `mcp-setup.sh` again. |

## How it is built

```
src/mcp/config.ts        client  names, limits, permission to connect, which tools are on
src/mcp/accounts.ts      client  how this app's accounts sign in and what they may see
src/mcp/data-access.ts   client  every column a tool can read, cut to the person's business and branches
src/mcp/tools/           client  the tools
src/mcp/changes/         client  the two-step changes; decide.ts presses the app's own Approve
src/mcp/server.ts, auth.ts, tool.ts, types.ts, oauth/     the same in every project
src/app/api/mcp, src/app/api/oauth, src/app/.well-known, src/app/mcp/connections     thin routes
deploy/mcp-readonly.sql  client  the database user's rights, column by column
```
- Sign-in is OAuth 2.1 with [oidc-provider](https://github.com/panva/node-oidc-provider): code + PKCE S256, access tokens of 10 minutes, refresh tokens that change on every use. Claude identifies itself with its client metadata document; only `claude.ai` documents and Claude's own return addresses are accepted.
- Every request checks signature, issuer, audience, expiry and scope, and reads the person's permissions again. No tool takes a tenant or a user as input.
- Reading runs in one read-only transaction with a limit of 8 seconds; 60 calls a minute per person, 20 of them changes.
- Changes use the proposals of `src/lib/ai/proposals.ts`. The extra kinds are in `src/lib/ai/office-changes.ts`; the assistant in the admin panel has no tool for those. `apply_change` calls `/api/assistant/decide` on `127.0.0.1` with a session of 30 seconds for the same person.
- `clientIdMetadataDocument` is still marked experimental in oidc-provider: the versions are pinned. Run `npx vitest run src/mcp` after any update of `oidc-provider`, `mcp-handler` or `@modelcontextprotocol/server`.
- Rate limits are kept in memory, which is right for one server process. With several, move them to the database.

**A new tool:** add what it reads to `VIEWS` in `data-access.ts` and the same columns to `mcp-readonly.sql`; write the tool in `tools/`; add its name to `config.ts` and an example to `inputs` in `tools.test.ts`. The tests fail while one of these is missing.

## Use it in another project

For a Next.js App Router app on Node 22.1+ with Postgres and drizzle.
1. Copy `src/mcp`, the four routes, `scripts/mcp-key.mjs`, `deploy/mcp-readonly.sql` and `deploy/mcp-setup.sh`.
2. `npm i -E oidc-provider@9.16.4 mcp-handler@2.6.0 @modelcontextprotocol/server@2.6.0 jose zod && npm i -DE @types/oidc-provider@9.16.1`
3. In `next.config.ts` add `"oidc-provider"` to `serverExternalPackages` and copy the two `rewrites`.
4. Rewrite the four client parts above. In `accounts.ts` keep the rule that a changed password changes the `mark`. If there are no branches, give every person one.
5. Adapt the page `src/app/mcp/connections` to the project's session, and the imports of `@/lib/env`, `@/lib/db/client` and `Permission`.
6. If the project has a middleware/proxy that sends visitors to a login page, leave out `/api/mcp`, `/api/oauth` and `/.well-known`.
7. Adapt `test-data.ts` and `inputs` in the tests until everything passes. Do not skip the tenant tests.
