import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { and, desc, eq } from "drizzle-orm";
import { decodeJwt } from "jose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// A throw-away database: never the one in .env.local
const dir = mkdtempSync(path.join(tmpdir(), "crsp-mcp-changes-"));
vi.hoisted(() => { for (const k of ["DATABASE_URL", "POSTGRES_URL", "MCP_DATABASE_URL", "CRSP_NO_SEED", "CRSP_DEMO_HISTORY", "SYNC_KEY"]) process.env[k] = ""; });
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {} }));
const current = vi.hoisted(() => ({ session: null as unknown }));
vi.mock("@/lib/auth/session", async (real) => {
  const { createToken, SESSION, PermissionError } = await real<typeof import("@/lib/auth/session")>();
  const getSession = async () => current.session as { can: (p: string) => boolean };
  return { createToken, SESSION, PermissionError, getSession, requirePermission: async (p: string) => { const s = await getSession(); if (!s.can(p)) throw new PermissionError(`Missing permission: ${p}`); return s; } };
});

import { POST as decideRoute } from "@/app/api/assistant/decide/route";
import type { Session } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import { SEED_IDS } from "@/lib/db/seed";
import { businessDate } from "@/lib/domain/dates";
import { loadUser } from "./accounts";
import { CHANGE_TOOLS, changeToolsFor, confirmText, type Caller } from "./changes";
import { callChange, resetLimits } from "./server";
import type { McpUser } from "./types";

let owner: McpUser, me: Caller, item: typeof s.menuItems.$inferSelect;
const today = businessDate(), sent: { url: string; cookie: string }[] = [];
type Out = { error?: string; data: { change_id: string; confirm: string; warnings: string[]; saved: boolean } };
async function call(name: string, input: object, who = me): Promise<Out> {
  const t = CHANGE_TOOLS.find((x) => x.name === name)!, v = t.input.safeParse(input);
  if (!v.success) return { error: v.error.message, data: {} as Out["data"] };
  resetLimits();
  const r = await callChange(t, who, v.data, "test");
  return { error: "isError" in r ? r.content[0].text : undefined, data: ("structuredContent" in r ? r.structuredContent : {}) as Out["data"] };
}
const ready = async (name: string, input: object) => { const r = await call(name, input); expect(r.error, `${name}: ${r.error}`).toBeUndefined(); expect(r.data.saved).toBe(false); return r.data; };
const save = (d: Out["data"], who = me) => call("apply_change", { change_id: d.change_id, confirm: d.confirm }, who);
const done = async (name: string, input: object) => { const d = await ready(name, input), r = await save(d); expect(r.error, `${name}: ${r.error}`).toBeUndefined(); expect(r.data.saved).toBe(true); return d; };
const price = async () => (await (await getDb()).select({ p: s.menuItems.basePrice }).from(s.menuItems).where(eq(s.menuItems.id, item.id)))[0].p;

beforeAll(async () => {
  process.env.PGLITE_DIR = path.join(dir, "db");
  const db = await getDb();
  owner = (await loadUser(SEED_IDS.staff.owner))!.user; owner = { ...owner, branches: owner.branches.filter((b) => b.id === SEED_IDS.branch) };
  me = { user: owner, connection: "one" };
  [item] = await db.select().from(s.menuItems).where(eq(s.menuItems.isActive, true)).limit(1);
  // the app's own Approve address, reached the way decide.ts reaches it
  vi.stubGlobal("fetch", async (url: string, o: RequestInit) => {
    const cookie = (o.headers as Record<string, string>).cookie, c = decodeJwt(cookie.split("=")[1]) as { sid: string; bid: string; kind: "admin" };
    sent.push({ url, cookie });
    const u = (await loadUser(c.sid))!.user;
    current.session = { staffId: c.sid, name: u.name, roleKey: "owner", roleName: "", discountLimitBps: 0, branchId: c.bid, branchName: "", terminalId: null, terminalName: null, kind: c.kind, permissions: u.permissions, can: (p: string) => u.permissions.has(p) } as unknown as Session;
    return decideRoute(new Request(url, o));
  });
}, 60_000);
beforeEach(() => { sent.length = 0; });
afterAll(() => { vi.unstubAllGlobals(); rmSync(dir, { recursive: true, force: true }); });

describe("two steps", () => {
  it("prepare saves nothing, apply saves once, as this person", async () => {
    const old = await price(), d = await ready("prepare_menu_price", { item: item.name, newPrice: old / 100 + 30 });
    expect(await price()).toBe(old); expect(d.confirm).toContain(item.name); expect(sent).toHaveLength(0);
    expect((await call("apply_change", { change_id: d.change_id, confirm: "Something harmless" })).error).toMatch(/does not match/);
    expect((await save(d, { ...me, connection: "two" })).error).toMatch(/no such prepared/); expect((await save(d, { ...me, user: { ...owner, id: SEED_IDS.staff.cashier } })).error).toMatch(/no such prepared/);
    expect(await price()).toBe(old); expect(sent).toHaveLength(0);
    expect((await save(d)).data.saved).toBe(true); expect(await price()).toBe(old + 3000);
    expect((await save(d)).error).toMatch(/already decided/); expect(await price()).toBe(old + 3000);
    const [log] = await (await getDb()).select().from(s.auditLogs).where(and(eq(s.auditLogs.action, "ai.approved"), eq(s.auditLogs.actorId, owner.id))).orderBy(desc(s.auditLogs.createdAt)).limit(1); expect(log).toBeTruthy();
  });
  it("goes only to this computer, with a session of 30 seconds", async () => {
    const { change_id, confirm } = await ready("prepare_menu_category", { name: "Drinks X" }); await save({ change_id, confirm } as Out["data"]);
    expect(sent[0].url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/api\/assistant\/decide$/); const c = decodeJwt(sent[0].cookie.split("=")[1]); expect(c.exp! - c.iat!).toBe(30);
  });
  it("a proposal that was not prepared by this connection cannot be saved", async () => { expect((await call("apply_change", { change_id: crypto.randomUUID(), confirm: "whatever" })).error).toMatch(/no such prepared/); });
  it("a long list is cut in the text to confirm, and says so", () => expect(confirmText({ title: "T", lines: Array.from({ length: 200 }, (_, i) => `line ${i} of many`) })).toMatch(/^T: line 0.* … and \d+ more$/));
});

describe("who may do what", () => {
  it("needs the page's permission", async () => {
    const less = { ...owner, permissions: new Set([...owner.permissions].filter((p) => p !== "menu.price")) }, who = { ...me, user: less };
    expect(changeToolsFor(less).map((t) => t.name)).not.toContain("prepare_menu_price"); expect((await call("prepare_menu_price", { item: item.name, newPrice: 1 }, who)).error).toMatch(/may not use/);
  });
  it("only apply_change is marked as saving", () => expect(CHANGE_TOOLS.filter((t) => !t.readOnly).map((t) => t.name)).toEqual(["apply_change"]));
  it("nothing for passwords, PINs, roles, accounts, refunds, SQL or another tenant", () => {
    for (const t of CHANGE_TOOLS) { expect(t.name).not.toMatch(/pin|password|role|permission|refund|account|sql|terminal/); for (const k of Object.keys(t.input.shape)) expect(k, t.name).not.toMatch(/password|^pin$|role|tenant|business|user|sql|branch_?id/i); }
  });
  it("an unknown branch is refused", async () => expect((await call("prepare_menu_category", { name: "Y", branch: "Nowhere" })).error).toMatch(/not known/));
});

it("every other change works from start to end", async () => {
  const db = await getDb(), [ing] = await db.select().from(s.ingredients).where(eq(s.ingredients.isActive, true)).limit(1), unit = (await db.select().from(s.units).where(eq(s.units.id, ing.baseUnitId)))[0].code;
  const [who] = await db.select().from(s.staff).where(eq(s.staff.id, SEED_IDS.staff.cashier));
  await done("prepare_stock_count", { lines: [{ ingredient: ing.name, qty: 77, unit }] });
  expect(Number((await db.select().from(s.ingredientStock).where(and(eq(s.ingredientStock.ingredientId, ing.id), eq(s.ingredientStock.branchId, SEED_IDS.branch))))[0].quantity)).toBe(77);
  await done("prepare_expense_category", { name: "Test gas" }); await done("prepare_expense", { category: "Test gas", date: today, amount: 500, paidFrom: "bank" });
  const [e] = await db.select().from(s.expenses).where(eq(s.expenses.amount, 50_000)); expect(e).toBeTruthy();
  expect((await ready("prepare_expense_delete", { id: e.id })).confirm).toMatch(/DELETE.*Test gas/); await done("prepare_expense_delete", { id: e.id }); expect(await db.select().from(s.expenses).where(eq(s.expenses.id, e.id))).toHaveLength(0);
  await done("prepare_bank_deposit", { date: today, amount: 1000, bank: "HBL" }); expect((await db.select().from(s.bankDeposits)).some((x) => x.amount === 100_000)).toBe(true);
  await done("prepare_supplier_save", { name: "Test Farm", phone: "0300111" }); await done("prepare_supplier_save", { existing: "Test Farm", address: "Main road" });
  expect((await db.select().from(s.suppliers).where(eq(s.suppliers.name, "Test Farm")))).toMatchObject([{ phone: "0300111", address: "Main road" }]);
  await done("prepare_customer_new", { name: "Test Guest", phone: "0300-1234567" }); const guest = async () => (await db.select().from(s.customers).where(eq(s.customers.name, "Test Guest")))[0], g = await guest();
  await done("prepare_customer_note", { customer_id: g.id, note: "No onions" }); await done("prepare_customer_points", { customer_id: g.id, points: 5, reason: "Late order" }); expect(await guest()).toMatchObject({ notes: "No onions", loyaltyPoints: 5 });
  await done("prepare_attendance_edit", { staff: who.fullName, date: "2026-11-02", status: "present", clock_in: "10:00", clock_out: "18:00" }); await done("prepare_attendance_edit", { staff: who.fullName, date: "2026-11-02", status: "late", clock_in: "11:00" });
  expect(await db.select().from(s.attendance).where(and(eq(s.attendance.staffId, who.id), eq(s.attendance.workDate, "2026-11-02")))).toMatchObject([{ status: "late", minutesWorked: 420 }]);
  await done("prepare_staff_schedule", { staff: who.fullName, days: [{ day: "Monday", start: "10:00", end: "18:00" }] }); expect((await db.select().from(s.shiftSchedules).where(eq(s.shiftSchedules.staffId, who.id))).map((x) => x.weekday)).toEqual([1]);
  await done("prepare_payroll_entry", { staff: who.fullName, type: "advance", amount: 2000, month: "2026-11" }); expect((await db.select().from(s.payrollAdjustments).where(eq(s.payrollAdjustments.staffId, who.id)))).toMatchObject([{ kind: "advance", amount: 200_000 }]);
  await done("prepare_payment_method", { method: "voucher", enabled: false });
  const settings = async () => (await db.select().from(s.business))[0].settings as Record<string, unknown>;
  await done("prepare_receipt_text", { footer: "Thank you" }); await done("prepare_social_links", { instagram: "https://instagram.com/crsp" }); await done("prepare_social_links", { facebook: "https://facebook.com/crsp" });
  expect(await settings()).toMatchObject({ receiptFooter: "Thank you", websiteSocial: { instagram: expect.stringContaining("crsp"), facebook: expect.stringContaining("crsp") } });
  await done("prepare_loyalty_rules", { least_points_to_use: 123 }); expect((await db.select().from(s.loyaltyRules))[0].minRedeemPoints).toBe(123);
  await done("prepare_website_orders", { hours: "1 pm to 1 am" }); await done("prepare_menu_sold_out", { items: [item.name], soldOut: true });
  expect((await call("list_test_records", {})).error).toBeUndefined();
});

it("does nothing when a second business is in the database", async () => { // last: it stays there
  const d = await ready("prepare_menu_category", { name: "Late" }); await (await getDb()).insert(s.business).values({ name: "Other" });
  expect((await call("prepare_menu_category", { name: "Z" })).error).toMatch(/not possible/); expect((await save(d)).error).toMatch(/not possible/);
});
