import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// A throw-away database: never the one in .env.local
const dir = mkdtempSync(path.join(tmpdir(), "crsp-mcp-"));
vi.hoisted(() => { for (const k of ["DATABASE_URL", "POSTGRES_URL", "MCP_DATABASE_URL", "CRSP_NO_SEED", "CRSP_DEMO_HISTORY"]) process.env[k] = ""; });
vi.mock("server-only", () => ({}));

import { getDb } from "@/lib/db/client";
import { SEED_IDS } from "@/lib/db/seed";
import type { Permission } from "@/lib/domain/permissions";
import { loadPnl } from "@/lib/queries/accounts";
import { loadDashboard } from "@/lib/queries/dashboard";
import { REPORTS } from "@/lib/reports/engine";
import { loadUser } from "./accounts";
import { mcpConfig } from "./config";
import { VIEWS, withData } from "./data-access";
import { callTool, resetLimits, toolsFor } from "./server";
import { addRecords, PRIVATE } from "./test-data";
import { TOOLS } from "./tools";
import type { McpUser } from "./types";

type Ids = Awaited<ReturnType<typeof addRecords>>;
const DAY = "2026-11-10", RANGE = { from: "2026-11-01", to: "2026-11-30" };
let a: Ids, a2: Ids, b: Ids, owner: McpUser, oneBranch: McpUser, stranger: McpUser;

/** Every tool with input that makes it return as much as it can. `r` = whose records the get_ tools ask for. */
const inputs = (r: Ids): Record<string, object[]> => ({
  get_business_overview: [RANGE], list_data_types: [{}], search_records: [{ query: "BB", page_size: 100 }, { query: "AA", page_size: 100 }], get_profit_report: [RANGE],
  get_sales_report: ["day", "week", "month", "branch", "product", "category", "order_type", "payment_method", "cashier"].map((group_by) => ({ ...RANGE, group_by })),
  list_orders: [{ page_size: 100 }], get_order: [{ id: r.order }], list_customers: [{ page_size: 100 }], get_customer: [{ id: r.customer }], list_products: [{ page_size: 100 }, { search: "BB" }], get_product: [{ id: r.product }],
  list_staff: [{ page_size: 100 }], get_staff_member: [{ id: r.person, ...RANGE }], list_shifts: [{}], list_inventory: [{ page_size: 100 }, { search: "BB" }], get_inventory_item: [{ id: r.ingredient }],
  list_suppliers: [{}], get_supplier: [{ id: r.supplier }], list_purchases: [{}], get_purchase: [{ id: r.purchase }], list_expenses: [{}], list_deliveries: [{}], get_recent_activity: [{ page_size: 100 }],
});
async function call(user: McpUser, name: string, input: object = {}) {
  const t = TOOLS.find((x) => x.name === name)!, parsed = t.input.safeParse(input);
  if (!parsed.success) return { error: parsed.error.message, text: "", data: {} as Record<string, never> };
  resetLimits();
  const r = await callTool(t, user, parsed.data, "test"), text = JSON.stringify(r);
  return { error: "isError" in r ? r.content[0].text : undefined, text, data: ("structuredContent" in r ? r.structuredContent : {}) as Record<string, never> };
}
const without = (u: McpUser, ...p: Permission[]): McpUser => ({ ...u, permissions: new Set([...u.permissions].filter((x) => !p.includes(x as Permission))) });

beforeAll(async () => {
  process.env.PGLITE_DIR = path.join(dir, "db");
  const db = await getDb();
  a = await addRecords(db, { mark: "AA", day: DAY, businessId: SEED_IDS.business, branchId: SEED_IDS.branch, total: 1234_56 });
  const [other] = (await db.execute(sql`insert into branches (business_id, code, name) values (${SEED_IDS.business}, 'A2X', 'Second place') returning id`)).rows as { id: string }[];
  a2 = await addRecords(db, { mark: "ZZ", day: DAY, businessId: SEED_IDS.business, branchId: other.id, total: 5000_00 });
  b = await addRecords(db, { mark: "BB", day: DAY, total: 9999_00 });
  owner = (await loadUser(SEED_IDS.staff.owner))!.user;
  oneBranch = { ...owner, branches: owner.branches.filter((x) => x.id === SEED_IDS.branch) };
  stranger = { ...(await loadUser(b.person))!.user, permissions: owner.permissions, branches: [{ id: b.branch, name: "BB branch", code: "BB1" }] };
}, 60_000);
beforeEach(() => resetLimits());
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("one business never sees another", () => {
  it("the test covers every tool, and no tool takes a tenant or user", () => {
    expect(Object.keys(inputs(a)).sort()).toEqual(TOOLS.map((t) => t.name).sort());
    expect([...mcpConfig.tools].sort()).toEqual(TOOLS.map((t) => t.name).sort());
    for (const t of TOOLS) expect(Object.keys(t.input.shape).filter((k) => /tenant|business|user|staff|owner/i.test(k)), t.name).toEqual([]);
  });
  for (const t of TOOLS) {
    it(t.name, async () => {
      const foreign = Object.values(b);
      for (const input of inputs(a)[t.name]) {
        const r = await call(owner, t.name, input);
        expect(r.error).toBeUndefined();
        expect(r.text.replaceAll('"BB"', "")).not.toContain("BB");
        for (const id of foreign) expect(r.text).not.toContain(id);
      }
      for (const input of inputs(b)[t.name]) {
        // the records are there, for their own owner …
        const own = await call(stranger, t.name, input);
        expect(own.error).toBeUndefined();
        // … and by id they do not exist for anybody else
        if ("id" in input) { expect(own.text).toContain("BB"); expect((await call(owner, t.name, input)).error).toMatch(/^No .+ with that id\.$/); }
      }
      if (!["list_data_types", "get_business_overview"].includes(t.name)) expect((await Promise.all(inputs(b)[t.name].map((i) => call(stranger, t.name, i)))).some((r) => r.text.includes("BB")), "their own data comes out").toBe(true);
    });
  }
  it("every view is cut to the business and to the branches by itself", async () => {
    const shared = ["people", "customers", "categories", "products", "product_names", "product_sizes", "recipes", "ingredients", "suppliers"]; // of the whole business, as in the app
    for (const name of Object.keys(VIEWS) as (keyof typeof VIEWS)[]) {
      const all = (u: McpUser) => withData(u, async (d) => JSON.stringify(await d.rows(sql`select * from ${d.from(name)} v`))), has = (text: string, r: Ids, mark: string) => text.includes(mark) || Object.values(r).filter((x) => x !== SEED_IDS.business).some((x) => text.includes(x));
      const mine = await all(owner), one = await all(oneBranch);
      expect(has(await all(stranger), b, "BB"), `${name}: test data is there`).toBe(true); expect(has(mine, b, "BB"), name).toBe(false); expect(has(mine, a2, "ZZ"), name).toBe(true);
      if (!shared.includes(name)) expect(has(one, a2, "ZZ"), `${name}, other branch`).toBe(false);
    }
  });
  it("ids of another business in a filter find nothing", async () => {
    expect((await call(owner, "list_orders", { customer_id: b.customer })).data).toMatchObject({ paging: { total_count: 0 } });
    expect((await call(owner, "list_purchases", { supplier_id: b.supplier })).data).toMatchObject({ paging: { total_count: 0 } });
    expect((await call(owner, "list_orders", { branch: "BB branch" })).error).toMatch(/^No branch with that name/);
  });
  it("a person of one branch sees only that branch", async () => {
    for (const [name, list] of Object.entries(inputs(a2))) for (const input of list) {
      if (["get_customer", "get_product", "get_inventory_item", "get_supplier", "list_customers", "list_products", "list_suppliers", "search_records", "list_data_types"].includes(name)) continue; // shared by all branches, as in the app
      const r = await call(oneBranch, name, input);
      if ("id" in input) expect(r.error, name).toMatch(/^No /); else expect(r.text, name).not.toContain("ZZ");
    }
    const shared = await call(oneBranch, "get_customer", { id: a2.customer });
    expect(shared.data).toMatchObject({ customer: { orders: 0, spent: 0 }, newest_orders: [] }); // the customer, but not the other branch's orders
  });
});

describe("permissions", () => {
  it("a tool of a missing permission is not listed and refuses to run", async () => {
    for (const t of TOOLS) for (const p of t.needs) {
      const who = without(owner, p);
      expect(toolsFor(who).map((x) => x.name), `${t.name} without ${p}`).not.toContain(t.name);
      expect((await call(who, t.name, inputs(a)[t.name][0])).error).toBe("This account may not use this tool.");
    }
  });
  it("hides salaries, recipes, profit, cashier sales and search results", async () => {
    expect((await call(owner, "get_staff_member", { id: a.person, ...RANGE })).data).toMatchObject({ salary: { amount: 77777 } });
    expect((await call(without(owner, "staff.salary_view"), "get_staff_member", { id: a.person, ...RANGE })).text).not.toMatch(/salary|77777/);
    expect((await call(without(owner, "inventory.recipes"), "get_product", { id: a.product })).text).not.toMatch(/recipe|ingredient/);
    expect((await call(without(owner, "report.financial"), "get_business_overview", RANGE)).text).not.toMatch(/profit|food_cost/);
    expect((await call(without(owner, "report.staff"), "get_sales_report", { ...RANGE, group_by: "cashier" })).error).toMatch(/may not see/);
    const few = await call(without(owner, "customer.view", "staff.view"), "search_records", { query: "AA" });
    expect(few.data).toMatchObject({ searched: ["orders", "products", "suppliers", "inventory"] }); expect(few.text).not.toContain("AA person");
  });
  it("the data layer checks again, whatever the tool does", async () => {
    for (const [name, v] of Object.entries(VIEWS)) for (const p of v.needs) await expect(withData(without(owner, p), async (d) => d.from(name as keyof typeof VIEWS))).rejects.toThrow(/may not see/);
  });
});

describe("numbers", () => {
  const branches = () => owner.branches.map((x) => x.id);
  it("sales are the dashboard's sales, for all branches and for one", async () => {
    for (const [who, ids] of [[owner, branches()], [oneBranch, [SEED_IDS.branch]]] as const) {
      const app = await loadDashboard([...ids], RANGE.from, RANGE.to), r = (await call(who, "get_business_overview", RANGE)).data as Record<string, unknown>;
      expect(app.sales).toBeGreaterThan(0);
      expect(r).toMatchObject({ sales: app.sales / 100, orders: app.orders, tax: app.tax / 100, currency: "PKR", timezone: "Asia/Karachi" });
      expect((await call(who, "get_sales_report", RANGE)).data).toMatchObject({ totals: { sales: app.sales / 100, orders: app.orders } });
      expect((await call(who, "list_orders", RANGE)).data).toMatchObject({ total_value_without_cancelled_and_held: app.sales / 100, paging: { total_count: app.orders * 3 } });
    }
  });
  it("profit is the app's profit", async () => {
    const app = await loadPnl(SEED_IDS.branch, RANGE.from, RANGE.to);
    expect((await call(oneBranch, "get_profit_report", RANGE)).data).toMatchObject({ sales: app.gross / 100, tax: app.tax / 100, refunds: app.refunded / 100, revenue: app.revenue / 100, food_cost: app.foodCost / 100, expenses_total: app.expenseTotal / 100, net_profit: app.net / 100 });
  });
  it("the groups add up to the total, and equal the app's daily report", async () => {
    const app = await REPORTS.find((r) => r.key === "sales-summary")!.run({ branchIds: branches(), ...RANGE });
    const day = (await call(owner, "get_sales_report", { ...RANGE, group_by: "day" })).data as unknown as { rows: { group: string; sales: number }[]; totals: { sales: number } };
    expect(day.rows.map((r) => [r.group, r.sales])).toEqual(app.rows.map((r) => [r.date, Number(r.total) / 100]));
    for (const group_by of ["week", "month", "branch", "order_type", "cashier"]) {
      const r = (await call(owner, "get_sales_report", { ...RANGE, group_by })).data as unknown as { rows: { sales: number }[] };
      expect(Math.round(r.rows.reduce((x, y) => x + y.sales, 0) * 100), group_by).toBe(Math.round(day.totals.sales * 100));
    }
  });
  it("large sums do not overflow", async () => {
    const db = await getDb();
    await db.execute(sql`update orders set total = 2000000000 where id in (${a.order}::uuid, ${a2.order}::uuid)`);
    try { expect((await call(owner, "get_business_overview", RANGE)).data).toMatchObject({ sales: 40_000_000 }); }
    finally { await db.execute(sql`update orders set total = 123456 where id = ${a.order}::uuid`); await db.execute(sql`update orders set total = 500000 where id = ${a2.order}::uuid`); }
  });
});

describe("pages, dates, empty results and wrong input", () => {
  it("pages through everything once", async () => {
    const seen: string[] = []; let page: number | null = 1, total = 0;
    while (page) {
      const r = (await call(owner, "list_products", { page, page_size: 7 })).data as unknown as { products: { id: string }[]; paging: { total_count: number; next_page: number | null } };
      expect(r.products.length).toBeLessThanOrEqual(7); seen.push(...r.products.map((p) => p.id)); page = r.paging.next_page; total = r.paging.total_count;
    }
    expect(total).toBeGreaterThan(7); expect(new Set(seen).size).toBe(total); expect(seen).toHaveLength(total);
    expect((await call(owner, "list_products", {})).data).toMatchObject({ paging: { page: 1, page_size: 25 } });
  });
  it("days are the shop's days, both ends included", async () => {
    const count = async (from: string, to: string) => ((await call(owner, "list_orders", { from, to })).data as unknown as { paging: { total_count: number } }).paging.total_count;
    expect(await count(DAY, DAY)).toBe(6); expect(await count("2026-11-01", "2026-11-09")).toBe(0); expect(await count("2026-11-11", "2026-11-30")).toBe(0);
    const db = await getDb(); // 1:30 at night in Karachi is still the day before in UTC
    await db.execute(sql`insert into audit_logs (business_id, actor_id, action, entity, created_at) values (${SEED_IDS.business}, ${a.person}, 'night.test', 'x', '2026-11-20T20:30:00Z')`);
    expect((await call(owner, "get_recent_activity", { from: "2026-11-21", to: "2026-11-21" })).data).toMatchObject({ activity: [{ at: "2026-11-21T01:30", action: "night.test" }] });
  });
  it("says zero when there is nothing", async () => {
    const empty = { from: "2020-01-01", to: "2020-01-31" };
    expect((await call(owner, "get_business_overview", empty)).data).toMatchObject({ sales: 0, orders: 0, average_order: 0, best_sellers: [] });
    expect((await call(owner, "get_sales_report", empty)).data).toMatchObject({ rows: [], paging: { total_count: 0, next_page: null } });
    expect((await call(owner, "get_profit_report", empty)).data).toMatchObject({ net_profit: 0, food_cost_percent: 0 });
    expect((await call(owner, "search_records", { query: "nothing like this" })).data).toMatchObject({ total_count: 0 });
  });
  it("refuses wrong input before it reaches the database", async () => {
    const bad: [string, object][] = [["list_orders", { page_size: 101 }], ["list_orders", { page: 0 }], ["list_orders", { from: "10/11/2026" }], ["list_orders", { from: "2026-02-31" }], ["list_orders", { status: "gone" }], ["get_order", { id: "1 or 1=1" }], ["get_order", {}],
      ["list_orders", { tenant_id: b.businessId }], ["get_business_overview", { business_id: b.businessId }], ["get_sales_report", { group_by: "password" }], ["get_recent_activity", { action: "a'; drop table orders" }], ["search_records", { query: "x" }]];
    for (const [name, input] of bad) expect(TOOLS.find((t) => t.name === name)!.input.safeParse(input).success, JSON.stringify(input)).toBe(false);
    expect((await call(owner, "list_orders", { from: "2026-11-30", to: "2026-11-01" })).error).toMatch(/must not be after/);
    expect((await call(owner, "get_sales_report", { from: "2000-01-01", to: "2026-01-01" })).error).toMatch(/at most 1100 days/);
    expect((await call(owner, "list_products", { search: "%" })).data).toMatchObject({ paging: { total_count: 0 } }); // a wildcard is only a character
    expect((await call(owner, "list_products", { search: "'; drop table orders; --" })).error).toBeUndefined();
  });
});

describe("safety", () => {
  it("no private value in any answer", async () => {
    for (const t of TOOLS) for (const r of [a, a2]) for (const input of inputs(r)[t.name]) {
      const out = (await call(owner, t.name, input)).text;
      for (const [what, value] of Object.entries(PRIVATE)) expect(out, `${what} in ${t.name}`).not.toContain(value);
      expect(out, t.name).not.toMatch(/password|pin_hash|cnic|0302|5550002|\$2[aby]\$/i);
    }
    expect((await call(owner, "get_customer", { id: a.customer })).data).toMatchObject({ customer: { phone_end: "002", name: "AA customer (number)" } });
  });
  it("the read-only database user is enough for every tool, and for nothing more", async () => {
    const db = await getDb(), file = readFileSync("deploy/mcp-readonly.sql", "utf8");
    const { $client } = db as unknown as { $client: { exec: (q: string) => Promise<unknown> } };
    // the live database came from Supabase with row level security on every table: a user without a policy silently sees nothing
    await $client.exec("do $$ declare t text; begin for t in select tablename from pg_tables where schemaname = 'public' loop execute format('alter table public.%I enable row level security', t); end loop; end $$");
    await $client.exec(file); await $client.exec(file); // safe to run again
    const answers = async () => { const out: Record<string, unknown[]> = {}; for (const t of TOOLS) { out[t.name] = []; for (const input of inputs(a)[t.name]) out[t.name].push(await withData(owner, (d) => t.run(d, t.input.parse(input) as never))); } return out; };
    const full = await answers();
    await db.execute(sql`set role crsp_mcp_ro`);
    try {
      expect(await answers()).toEqual(full); // the same answers, not only no error
      for (const q of ["select password_hash from staff", "select pin_hash from staff", "select cnic from staff", "select * from customers", "select notes from customers", "select card_last4 from payments", "select delivery_address from orders", "select before from audit_logs", "select * from mcp.oauth", "select settings from business",
        "delete from orders", "update menu_items set base_price = 0", "insert into units (code) values ('x')", "create table x (a int)"]) await expect(db.execute(sql.raw(q)), q).rejects.toThrow();
    } finally { await db.execute(sql`reset role`); }
  });
  it("a tool cannot write, even with the app's own database user", async () => {
    await expect(withData(owner, (d) => d.rows(sql`update menu_items set base_price = 0`))).rejects.toThrow();
  });
  it("tools reach the database through the data layer only", () => {
    for (const f of readdirSync("src/mcp/tools")) expect(readFileSync(`src/mcp/tools/${f}`, "utf8"), f).not.toMatch(/public\.|getDb|db\/client|db\/schema|sql\.raw/);
  });
  it("an unexpected failure tells nothing about the database", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = { ...TOOLS[0], run: (d: { rows: (q: unknown) => Promise<unknown> }) => d.rows(sql`select secret_column from hidden_table`) } as never;
    const out = JSON.stringify(await callTool(broken, owner, {}, "test"));
    expect(out).toContain("Something went wrong"); expect(out).not.toMatch(/secret_column|hidden_table|select |relation|stack|node_modules/); quiet.mockRestore();
  });
  it("limits the calls of one person, and logs without values", async () => {
    const t = TOOLS.find((x) => x.name === "list_data_types")!, db = await getDb();
    await db.execute(sql`delete from mcp.tool_calls`);
    for (let i = 0; i < mcpConfig.limits.callsPerMinute; i++) expect(await callTool(t, owner, {}, "test")).not.toHaveProperty("isError");
    expect(JSON.stringify(await callTool(t, owner, {}, "test"))).toContain("Too many requests");
    expect(await callTool(t, stranger, {}, "test")).not.toHaveProperty("isError"); // nobody else is slowed down
    await vi.waitFor(async () => expect((await db.execute(sql`select 1 from mcp.tool_calls`)).rows).toHaveLength(mcpConfig.limits.callsPerMinute + 2));
    const [log] = (await db.execute(sql`select * from mcp.tool_calls where not ok`)).rows as Record<string, unknown>[];
    expect(log).toMatchObject({ user_id: owner.id, tenant_id: SEED_IDS.business, tool: "list_data_types", error_code: "rate_limited" });
    expect(Object.keys(log).sort()).toEqual(["at", "client_id", "error_code", "id", "ms", "ok", "tenant_id", "tool", "user_id"]);
  });
});
