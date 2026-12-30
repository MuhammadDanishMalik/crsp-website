import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// A throw-away database: never the one in .env.local
const dir = mkdtempSync(path.join(tmpdir(), "crsp-ai-"));
vi.hoisted(() => { process.env.DATABASE_URL = ""; process.env.POSTGRES_URL = ""; process.env.SYNC_KEY = ""; process.env.CRSP_NO_SEED = ""; });
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
const current = vi.hoisted(() => ({ session: null as unknown }));
vi.mock("@/lib/auth/session", () => {
  class PermissionError extends Error {}
  const getSession = async () => current.session as { can: (p: string) => boolean };
  return { PermissionError, getSession, requirePermission: async (p: string) => { const s = await getSession(); if (!s.can(p)) throw new PermissionError(`Missing permission: ${p}`); return s; } };
});

import type { Session } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import { SEED_IDS } from "@/lib/db/seed";
import { businessDate } from "@/lib/domain/dates";
import { applyMovement } from "@/lib/inventory/stock";
import { answer, claimsCard } from "./agent";
import { decide, setOpeningStock } from "./proposals";
import { VIEWS } from "./query";
import { runTool, toolSpecs } from "./tools";

const login = (deny: string[] = []): Session => ({ staffId: SEED_IDS.staff.owner, name: "Owner", roleKey: "owner", roleName: "Owner", discountLimitBps: 0, branchId: SEED_IDS.branch, branchName: "Main", terminalId: null, terminalName: null, kind: "admin", permissions: new Set(), can: (p: string) => !deny.includes(p) }) as unknown as Session;
const owner = login();
const branchId = SEED_IDS.branch;
const daysAgo = (n: number) => businessDate(new Date(Date.now() - n * 86_400_000));
const noon = (d: string) => new Date(`${d}T12:00:00+05:00`);
let ings: (typeof s.ingredients.$inferSelect)[] = [];
const qtyOf = async (id: string) => Number((await (await getDb()).select().from(s.ingredientStock).where(and(eq(s.ingredientStock.branchId, branchId), eq(s.ingredientStock.ingredientId, id))))[0]?.quantity ?? 0);
const move = async (id: string, qty: number, type: "sale" | "count", d: string) => (await getDb()).transaction((tx) => applyMovement(tx, { branchId, ingredientId: id, qty, type, at: noon(d) }));
const call = async (name: string, args: object, who = owner) => runTool(who, name, JSON.stringify(args));

beforeAll(async () => {
  process.env.PGLITE_DIR = dir;
  const db = await getDb();
  ings = (await db.select().from(s.ingredients)).filter((i) => !i.isImported);
  expect(ings.length).toBeGreaterThan(5);
}, 60_000);
beforeEach(() => { current.session = owner; });
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("opening stock", () => {
  it("is booked on its own day and saying it twice changes nothing", async () => {
    const i = ings[0];
    const before = await qtyOf(i.id);
    await move(i.id, -20, "sale", daysAgo(3));
    await setOpeningStock(owner, daysAgo(5), [{ ingredientId: i.id, base: before + 100 }]);
    expect(await qtyOf(i.id)).toBeCloseTo(before + 80);
    await setOpeningStock(owner, daysAgo(5), [{ ingredientId: i.id, base: before + 100 }]);
    expect(await qtyOf(i.id)).toBeCloseTo(before + 80);
  });
  it("does not disturb a later stock count", async () => {
    const i = ings[1];
    await move(i.id, 30 - (await qtyOf(i.id)), "count", daysAgo(2));
    await setOpeningStock(owner, daysAgo(6), [{ ingredientId: i.id, base: 500 }]);
    expect(await qtyOf(i.id)).toBeCloseTo(30);
    const h = JSON.parse((await call("stock_history", { ingredient: i.name, from: daysAgo(6), to: daysAgo(0) })).text);
    expect(h.opening).toBeCloseTo(500); expect(h.now).toBeCloseTo(30);
  });
});

describe("approval", () => {
  it("changes nothing until approved, and only once", async () => {
    const i = ings[2], db = await getDb(), before = await qtyOf(i.id);
    const unit = (await db.select().from(s.units).where(eq(s.units.id, i.baseUnitId)))[0].code;
    expect((await call("propose_purchase", { supplier: "Test Trader", billDate: daysAgo(1), lines: [{ ingredient: i.name, qty: 10, unit, totalRupees: 500 }] })).text).toMatch(/Ask if it is one of these/);
    const { card, text } = await call("propose_purchase", { supplier: "Test Trader", newSupplier: true, billDate: daysAgo(1), lines: [{ ingredient: i.name, qty: 10, unit, totalRupees: 500 }] });
    expect(card, text).toBeTruthy();
    expect(await qtyOf(i.id)).toBeCloseTo(before);
    const both = await Promise.all([decide(owner, card!.id, true), decide(owner, card!.id, true)]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(await qtyOf(i.id)).toBeCloseTo(before + 10);
    const days = JSON.parse((await call("day_checklist", { from: daysAgo(1), to: daysAgo(1) })).text).days;
    expect(days[0].bills).toBe(1); // booked on the bill's day, not today
    const again = await call("propose_purchase", { supplier: "Test Trader", billDate: daysAgo(1), lines: [{ ingredient: i.name, qty: 10, unit, totalRupees: 500 }] });
    expect(again.card!.warnings.join()).toMatch(/already be entered/);
  });
  it("a rejected card can never be approved later", async () => {
    const { card } = await call("propose_remember", { fact: "Closed on 14 August" });
    expect((await decide(owner, card!.id, false)).ok).toBe(true);
    expect((await decide(owner, card!.id, true)).ok).toBe(false);
  });
  it("someone else, or a login without the permission, cannot approve", async () => {
    const { card } = await call("propose_sadqa_percent", { percent: 3, items: "all" });
    expect((await decide({ ...owner, staffId: SEED_IDS.staff.cashier }, card!.id, true)).ok).toBe(false);
    current.session = login(["sadqa.manage"]);
    await expect(decide(current.session as Session, card!.id, true)).rejects.toThrow(/Missing permission/);
    current.session = owner;
    expect((await decide(owner, card!.id, true)).ok).toBe(true);
    const rules = await (await getDb()).select().from(s.sadqaRules);
    expect(rules.length).toBeGreaterThan(5); expect(rules.every((r) => r.percentBps === 300)).toBe(true);
  });
  it("finds the best sadqa day even when it is older than the listed 31 days", async () => {
    const db = await getDb();
    const [term] = await db.select().from(s.terminals).limit(1), [item] = await db.select().from(s.menuItems).limit(1);
    const made = Array.from({ length: 40 }, (_, k) => ({ id: crypto.randomUUID(), n: k + 1 }));
    await db.insert(s.orders).values(made.map(({ id, n }) => ({ id, branchId, terminalId: term.id, createdBy: SEED_IDS.staff.owner, orderNo: `SADQA-${n}`, type: "takeaway" as const, status: "completed" as const, businessDate: daysAgo(n) })));
    await db.insert(s.orderItems).values(made.map(({ id, n }) => ({ orderId: id, itemId: item.id, nameSnapshot: item.name, lineTotal: 200_000_00, sadqaAmount: n === 40 ? 9_999_900 : 100 })));
    const { text } = await call("sadqa", {});
    const r = JSON.parse(text) as { highestDay: { date: string; amount: string }; latestDaysOnly: unknown[]; daysCounted: number; months: { month: string }[] };
    expect(r.highestDay.date).toBe(daysAgo(40)); expect(r.highestDay.amount).toContain("99,999");
    expect(r.latestDaysOnly).toHaveLength(31); expect(r.daysCounted).toBeGreaterThanOrEqual(40);
    expect(r.months[0].month).toBe(daysAgo(40).slice(0, 7));
    await db.delete(s.orderItems).where(inArray(s.orderItems.orderId, made.map((m) => m.id))); await db.delete(s.orders).where(inArray(s.orders.id, made.map((m) => m.id)));
  });
  it("changes a price, adds an item and an expense only after Approve", async () => {
    const db = await getDb(), [item] = await db.select().from(s.menuItems).where(eq(s.menuItems.isActive, true)).limit(1);
    const priceOf = async () => { const [m] = await db.select().from(s.menuItems).where(eq(s.menuItems.id, item.id)), [o] = await db.select().from(s.branchMenuItems).where(and(eq(s.branchMenuItems.branchId, branchId), eq(s.branchMenuItems.itemId, item.id))); return o?.price ?? m.basePrice; };
    const old = await priceOf(), first = (await call("propose_menu_price", { item: item.name, newPrice: old / 100 + 50 })).card!, second = (await call("propose_menu_price", { item: item.name, newPrice: old / 100 + 70 })).card!;
    expect(await priceOf()).toBe(old);
    expect((await decide(owner, first.id, true)).ok).toBe(true); expect(await priceOf()).toBe(old + 5000);
    expect((await decide(owner, second.id, true)).ok).toBe(false); expect(await priceOf()).toBe(old + 5000); // made for a price that is gone
    expect((await call("propose_menu_price", { item: item.name, newPrice: 1 })).card!.warnings.join()).toMatch(/digit/);

    const [cat] = await db.select().from(s.categories).limit(1), count = async () => (await db.select().from(s.menuItems).where(eq(s.menuItems.name, "Test Peri Wrap"))).length;
    const made = (await call("propose_menu_item", { name: "Test Peri Wrap", category: cat.name, price: 450 })).card!;
    expect(await count()).toBe(0); expect((await decide(owner, made.id, true)).ok).toBe(true); expect(await count()).toBe(1);
    expect((await call("propose_menu_item", { name: "test peri wrap", category: cat.name, price: 450 })).text).toMatch(/already exists/);
    await db.update(s.menuItems).set({ isActive: false }).where(eq(s.menuItems.name, "Test Peri Wrap"));

    const [kind] = await db.select().from(s.expenseCategories).limit(1), args = { category: kind.name, date: daysAgo(0), amount: 1234, paidFrom: "cash" };
    const bill = (await call("propose_expense", args)).card!;
    expect((await decide(owner, bill.id, true)).ok).toBe(true);
    expect((await call("propose_expense", args)).card!.warnings).toHaveLength(1);
    expect((await call("propose_expense", { ...args, date: daysAgo(-2) })).text).toMatch(/future/);
  });
  it("takes an item off the menu and puts it back", async () => {
    const db = await getDb();
    const [item] = await db.select().from(s.menuItems).where(eq(s.menuItems.isActive, true)).limit(1);
    const on = async () => (await db.select().from(s.menuItems).where(eq(s.menuItems.id, item.id)))[0].isActive;
    await decide(owner, (await call("propose_menu_show", { items: [item.name], show: false })).card!.id, true);
    expect(await on()).toBe(false);
    await decide(owner, (await call("propose_menu_show", { items: [item.name], show: true })).card!.id, true);
    expect(await on()).toBe(true);
  });
});

describe("permissions and doubts", () => {
  it("a login without money rights gets no money tools, even if the AI asks", async () => {
    const staff = login(["money.view", "report.financial", "report.sales"]);
    expect(toolSpecs(staff).map((t) => t.function.name)).not.toContain("profit");
    expect((await call("profit", {}, staff)).text).toMatch(/may not/);
    expect((await call("report", { key: "sales-summary" }, staff)).text).toMatch(/may not/);
    expect((await call("report", { key: "customers" })).text).toMatch(/^Error/);
  });
  it("reads every section without errors, and gives no phone, PIN, password or ID card number", async () => {
    const db = await getDb(), today = businessDate();
    const [biz] = await db.select().from(s.business).limit(1);
    await db.insert(s.customers).values({ businessId: biz.id, phone: "03001234567", name: "Test Buyer", notes: "call 0300-7654321" });
    const args: Record<string, object> = { plan: { title: "Plan", goal: "Sell more on Mondays", steps: [{ when: "Monday", what: "Offer it" }, { when: "Sunday", what: "Look at it" }], checks: ["More orders"] }, restock: { item: "cold drink" }, periods: { from: daysAgo(3) }, payroll: { month: today.slice(0, 7) }, day_end: { date: today }, compare: { from: today, to: today, againstFrom: daysAgo(1), againstTo: daysAgo(1) }, customers: { search: "0300123" }, orders: { item: "a", status: "voided", customer: "x" }, activity: { person: "a" }, report: { key: "sales-summary" }, query: { title: "Test", sql: "select count(*) as orders from orders" }, analyse: { groupBy: ["weekday"] }, sadqa_what_if: { percent: 3, items: "all" }, stock_history: { ingredient: ings[0].name } };
    const reads = toolSpecs(owner).map((t) => t.function.name).filter((x) => !x.startsWith("propose_") && x !== "weather");
    expect(reads.length).toBeGreaterThan(22);
    let all = "";
    for (const name of reads) { const r = await call(name, args[name] ?? {}); expect(r.text, name).not.toMatch(/^Error/); all += r.text; }
    expect(all).toContain("Test Buyer"); expect(all).toContain("…567");
    expect(all).not.toMatch(/1234567|7654321|\$2[aby]\$|pinHash|passwordHash|cnic/i);
  });
  it("works out sales questions of any shape", async () => {
    const db = await getDb(), today = businessDate();
    const [term] = await db.select().from(s.terminals).limit(1), items = await db.select().from(s.menuItems).limit(2), [buyer] = await db.select().from(s.customers).where(eq(s.customers.name, "Test Buyer"));
    const order = { id: crypto.randomUUID(), branchId, terminalId: term.id, businessDate: today, orderNo: "T-1", type: "takeaway" as const, status: "completed" as const, customerId: buyer.id, total: 900_00, createdBy: owner.staffId };
    await db.insert(s.orders).values([order, { ...order, id: crypto.randomUUID(), orderNo: "T-2", customerId: null, total: 300_00 }]);
    await db.insert(s.orderItems).values(items.map((i) => ({ orderId: order.id, itemId: i.id, nameSnapshot: i.name, unitPrice: 450_00, lineTotal: 450_00 })));
    const top = JSON.parse((await call("analyse", { groupBy: ["customer"], from: today })).text);
    expect(top.rows[0]).toMatchObject({ customer: "Test Buyer …567", sales: "Rs 900", orders: 1 }); expect(top.rows[1].customer).toBe("(no customer saved)"); expect(top.total).toMatchObject({ sales: "Rs 1,200", orders: 2 });
    const pair = JSON.parse((await call("analyse", { groupBy: ["item"], withItem: items[0].name, from: today, sortBy: "units" })).text);
    expect(pair.rows).toHaveLength(1); expect(pair.rows[0]).toMatchObject({ item: items[1].name, units: 1 });
    for (const g of [["date"], ["month", "category"], ["weekday", "hour"], ["size"], ["order_type"], ["payment"], ["cashier", "item"], []]) for (const sortBy of ["sales", "units", "margin", "averageOrder", "label"]) expect((await call("analyse", { groupBy: g, sortBy, weekdays: [0, 1, 2, 3, 4, 5, 6], hourFrom: 20, hourTo: 19, minOrderRupees: 1 })).text, `${g} ${sortBy}`).not.toMatch(/^Error/);
    expect((await call("analyse", { groupBy: ["payment", "item"] })).text).toMatch(/^Error/);
  });
  it("answers a free query, and only from its own safe views", async () => {
    const run = async (sql: string, who = owner) => (await call("query", { title: "Test", sql }, who)).text;
    expect(JSON.parse(await run("select customer, sum(total) as spent from orders where status = 'completed' and customer is not null group by customer")).rows).toEqual([{ customer: "Test Buyer", spent: 900 }]);
    expect(JSON.parse(await run("with x as (select l.item, count(distinct o.order_id) as orders from orders o join order_lines l on l.order_id = o.order_id group by l.item) select count(*) as items from x")).rows).toEqual([{ items: 2 }]);
    expect(await run("select phone_end from customers where name = 'Test Buyer'")).toContain("567");
    const viaCard = await call("query", { title: "Orders so far", sql: "select count(*) as orders, sum(total) as sales from orders where status = 'completed'", moneyColumns: ["sales"] });
    expect(viaCard.visual?.tiles).toEqual([{ label: "Orders", value: "2" }, { label: "Sales", value: "Rs 1,200" }]);
    // Nothing outside the views, whatever is written
    for (const bad of [
      "select pin_hash from staff", "select phone from customers", "select * from orders, pos_sessions", "select * from orders, public.staff", "select * from orders, public . staff", 'select * from orders, "public"."staff"', "select * from orders, drizzle.__drizzle_migrations",
      "select * from orders, pg_shadow", "select * from orders, information_schema.tables", "select * from orders, audit_logs", "select * from orders, payment_method_settings", "delete from orders", "update orders set total = 0", "with x as (delete from orders returning *) select * from x",
      "select * from orders; delete from orders", "select 1) x; delete from orders where (1=1", "select * from orders) a, (select 1", "select set_config('a','b',false) from orders", "select pg_sleep(9) from orders", "select query_to_xml('select 1',true,true,'') from orders", "select generate_series(1,9) from orders", "select * into x from orders", "select * from orders for update", "table orders",
      "select * from orders /* x */", "select $$a$$ from orders", "select 'a' 'b from orders",
    ]) expect(await run(bad), bad).toMatch(/^Error/);
    expect(await (await getDb()).select().from(s.orders)).not.toHaveLength(0);
    expect(await run("select count(*) as c from menu a, menu b, menu c, menu d, menu e, menu f, menu g, menu h")).toMatch(/too heavy/);
    // Each view keeps the permission of its page
    expect(await run("select * from orders", login(["money.view"]))).toMatch(/may not do that/);
    expect(await run("select salary from salaries", login(["staff.salary_view"]))).toMatch(/Read from one of these/);
    expect(await run("select * from orders o join salaries s on true", login(["staff.salary_view"]))).toMatch(/^Error/);
  });
  it("every view opens", async () => { for (const v of Object.keys(VIEWS)) expect((await call("query", { title: "Test", sql: `select * from ${v} limit 3` })).text, v).not.toMatch(/^Error/); });
  it("a login only gets the sections it may open", () => {
    const names = toolSpecs(login(["customer.view", "staff.salary_view", "audit.view"])).map((t) => t.function.name);
    for (const x of ["customers", "payroll", "activity"]) expect(names).not.toContain(x);
  });
  it("notices stock below zero", async () => {
    const i = ings[3];
    await move(i.id, -(await qtyOf(i.id)) - 5, "sale", daysAgo(1));
    expect((await call("check_records", { from: daysAgo(7), to: daysAgo(0) })).text).toContain(i.name);
  });
  it("sends every tool as a plain object schema", () => { for (const t of toolSpecs(owner)) expect((t.function.parameters as { type: string }).type, t.function.name).toBe("object"); });
});

describe("spending guards", () => {
  const ask = () => answer(owner, [{ role: "user", text: "hi" }], [], null);
  const reply = (status: number, message: object = {}) => new Response(JSON.stringify(status === 200 ? { choices: [{ finish_reason: "stop", message }] } : { error: "x" }), { status });
  beforeEach(() => { Object.assign(process.env, { AI_API_KEY: `test-${Math.random()}-0123456789abcdef`, AI_DAILY_LIMIT: "1000" }); (globalThis as { __crspAiRate?: Map<string, unknown> }).__crspAiRate?.clear(); });

  it("no key: no call at all", async () => { process.env.AI_API_KEY = ""; const f = vi.spyOn(globalThis, "fetch"); await expect(ask()).rejects.toThrow(/not set/); expect(f).not.toHaveBeenCalled(); f.mockRestore(); });
  it("a refused key is tried once, then left alone", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockImplementation(async () => reply(401));
    await expect(ask()).rejects.toThrow(/refused the key/); await expect(ask()).rejects.toThrow(/refused the key/);
    expect(f).toHaveBeenCalledTimes(1); f.mockRestore();
  });
  it("stops at the daily limit", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockImplementation(async () => reply(200, { content: "ok" }));
    const { used } = await ask();
    process.env.AI_DAILY_LIMIT = String(used);
    await expect(ask()).rejects.toThrow(/limit/); expect(f).toHaveBeenCalledTimes(1); f.mockRestore();
  });
  it("never says a card is there when there is none", async () => {
    expect(["Card laga diya hai: chicken Rs 640.", "In dono ko hatane ka card screen par hai", "Approve kar dein"].map(claimsCard)).toEqual([true, true, true]);
    expect(["Bill de dein to purchase ka card laga deta hoon.", "Card payment Rs 4,000 thi", "Kal 12 orders card se aaye"].map(claimsCard)).toEqual([false, false, false]);
    const said = ["Card laga diya hai.", "Abhi card nahi bana. Kitne kilo?"], f = vi.spyOn(globalThis, "fetch").mockImplementation(async () => reply(200, { content: said.shift() ?? "?" }));
    expect((await ask()).reply).toBe("Abhi card nahi bana. Kitne kilo?"); expect(f).toHaveBeenCalledTimes(2); f.mockRestore();
  });
  it("thinks less when there was no room left, once", async () => {
    const cut = () => new Response(JSON.stringify({ choices: [{ finish_reason: "length", message: { content: "", tool_calls: [{ id: "1", type: "function", function: { name: "menu", arguments: "{" } }] } }] })), said = [cut(), reply(200, { content: "Theek hai." })];
    const f = vi.spyOn(globalThis, "fetch").mockImplementation(async () => said.shift() ?? cut());
    expect((await ask()).reply).toBe("Theek hai."); expect(f).toHaveBeenCalledTimes(2); expect(JSON.parse(String(f.mock.calls[1][1]!.body)).reasoning_effort).toBe("low");
    await expect(ask()).rejects.toThrow(/too long/); expect(f).toHaveBeenCalledTimes(4); f.mockRestore();
  });
  it("never makes more than 9 calls for one question", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockImplementation(async () => reply(200, { content: "", tool_calls: [{ id: "1", type: "function", function: { name: "menu", arguments: "{}" } }] }));
    await ask(); expect(f).toHaveBeenCalledTimes(9); f.mockRestore();
  });
});
