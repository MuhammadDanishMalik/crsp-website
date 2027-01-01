import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// A throw-away database: never the one in .env.local
const dir = mkdtempSync(path.join(tmpdir(), "crsp-control-"));
vi.hoisted(() => { process.env.CRSP_DATA_DIR = `${process.env.TMPDIR ?? "/tmp"}/crsp-control-files`; process.env.DATABASE_URL = ""; process.env.POSTGRES_URL = ""; process.env.SYNC_KEY = ""; process.env.CRSP_NO_SEED = ""; });
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {} }));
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
import { addDays } from "@/lib/queries/dashboard";
import { GET as photoRoute } from "@/app/api/photo/[name]/route";
import { imageOf } from "@/lib/domain/menu-images";
import { loadPublicMenu } from "@/lib/queries/menu";
import { clearMenuCache } from "@/lib/realtime/menu-cache";
import { suspects } from "./dummy";
import { missingData, sheet } from "./missing";
import { planLines } from "./visuals";
import { decide, shopNotes } from "./proposals";
import { runTool } from "./tools";

const login = (deny: string[] = []): Session => ({ staffId: SEED_IDS.staff.owner, name: "Owner", roleKey: "owner", roleName: "Owner", discountLimitBps: 0, branchId: SEED_IDS.branch, branchName: "Main", terminalId: null, terminalName: null, kind: "admin", permissions: [], can: (p: string) => !deny.includes(p) }) as unknown as Session;
const owner = login(), B = SEED_IDS.branch, today = businessDate();
const call = (name: string, args: object, who = owner) => runTool(who, name, JSON.stringify(args));
/** Shows the card, checks that nothing happens before Approve, then approves. */
const yes = async (name: string, args: object) => { const r = await call(name, args); expect(r.card, r.text).toBeTruthy(); const d = await decide(owner, r.card!.id, true); expect(d, JSON.stringify(d)).toMatchObject({ ok: true }); return { card: r.card!, d: d as typeof d & { ok: true } }; };
const part = async (key: string) => (await missingData(owner)).parts.find((p) => p.key === key)!;
let till = "", items: (typeof s.menuItems.$inferSelect)[] = [];
const order = (no: string, day: string, total: number, more: object = {}) => ({ id: crypto.randomUUID(), branchId: B, terminalId: till, createdBy: SEED_IDS.staff.cashier, orderNo: no, type: "takeaway" as const, status: "completed" as const, businessDate: day, subtotal: total, total, ...more });

beforeAll(async () => {
  process.env.PGLITE_DIR = path.join(dir, "db");
  const db = await getDb();
  till = (await db.select().from(s.terminals).limit(1))[0].id; items = await db.select().from(s.menuItems).where(eq(s.menuItems.isActive, true));
}, 60_000);
beforeEach(() => { current.session = owner; });
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("changes by card", () => {
  it("renames, moves and adds on the menu, and says where it was done", async () => {
    const price = async (n: string) => (JSON.parse((await call("menu", {})).text) as { name: string; price: string }[]).find((x) => x.name === n)?.price;
    const db = await getDb(), it0 = items[0], was = await price(items[0].name), get = async () => (await db.select().from(s.menuItems).where(eq(s.menuItems.id, it0.id)))[0];
    const { d } = await yes("propose_menu_edit", { item: it0.name, newName: "Zinger Special" });
    expect((await get()).name).toBe("Zinger Special"); expect(d.touched).toMatchObject({ page: "/admin/menu", did: "changed", names: ["Zinger Special"] });
    await yes("propose_menu_edit", { item: "Zinger Special", newName: it0.name });
    await yes("propose_menu_category", { name: "Winter Deals" });
    expect(await db.select().from(s.categories).where(eq(s.categories.name, "Winter Deals"))).toHaveLength(1);
    await yes("propose_menu_edit", { item: it0.name, category: "Winter Deals" });
    expect((await get()).categoryId).toBe((await db.select().from(s.categories).where(eq(s.categories.name, "Winter Deals")))[0].id);
    expect(was).toMatch(/Rs/); expect(await price(it0.name)).toBe(was); // nothing else moved
  });
  it("switches online orders off and on", async () => {
    const { d } = await yes("propose_website_orders", { open: false, message: "Closed for today" });
    expect(d.touched?.page).toBe("/admin/settings"); await yes("propose_website_orders", { open: true });
  });
  it("cancels one order, only the one that was named", async () => {
    const db = await getDb(); await db.insert(s.orders).values([order("C-1", today, 500_00), order("C-2", today, 700_00)]);
    await yes("propose_order_cancel", { orderNo: "C-1", date: today, reason: "Customer left" });
    const st = async (no: string) => (await db.select().from(s.orders).where(eq(s.orders.orderNo, no)))[0].status;
    expect([await st("C-1"), await st("C-2")]).toEqual(["voided", "completed"]);
    expect((await call("propose_order_cancel", { orderNo: "C-404", date: today, reason: "x y" })).text).toMatch(/^Error/);
  });
  it("adds a stock item once, and pays a supplier on paper", async () => {
    const db = await getDb();
    const { d } = await yes("propose_ingredient", { name: "Paper Straw", unit: "pc", rupeesPerUnit: 2 }); expect(d.touched).toMatchObject({ did: "added", names: ["Paper Straw"] });
    expect((await call("propose_ingredient", { name: "paper straw", unit: "pc", rupeesPerUnit: 2 })).text).toMatch(/^Error/);
    const [sup] = await db.insert(s.suppliers).values({ businessId: (await db.select().from(s.business))[0].id, name: "Khan Traders", balance: 5000_00 }).returning();
    await yes("propose_supplier_payment", { supplier: "Khan Traders", amount: 2000, method: "cash" });
    expect((await db.select().from(s.suppliers).where(eq(s.suppliers.id, sup.id)))[0].balance).toBe(3000_00);
    await yes("propose_sadqa_given", { date: today, amount: 500, note: "Mosque" });
  });
  it("a rejected card changes nothing, and a login without the right gets no card", async () => {
    const r = await call("propose_menu_category", { name: "Never" }); expect((await decide(owner, r.card!.id, false)).ok).toBe(true);
    expect(await (await getDb()).select().from(s.categories).where(eq(s.categories.name, "Never"))).toHaveLength(0);
    expect((await call("propose_order_cancel", { orderNo: "C-2", date: today, reason: "test" }, login(["order.void"]))).text).toMatch(/may not/);
  });
});

describe("data that is missing", () => {
  it("counts installed prices and recipes as missing until the shop gives its own", async () => {
    const p0 = await part("prices"), r0 = await part("recipes"), s0 = await part("stock");
    expect([p0.done, r0.done, s0.done]).toEqual([0, 0, 0]); expect(p0.total).toBeGreaterThan(20); expect(p0.question).toContain(p0.missing[0]);
    const [a, b] = p0.missing, ings = await (await getDb()).select().from(s.ingredients), units = await (await getDb()).select().from(s.units);
    const unit = (n: string) => units.find((u) => u.id === ings.find((i) => i.name === n)!.baseUnitId)!.code, was = ings.find((i) => i.name === b)!.avgCost;
    await yes("propose_cost_price", { lines: [{ ingredient: a, rupees: 777, per: 10, unit: unit(a) }] });
    expect((await part("prices")).done).toBe(1);
    await yes("propose_cost_price", { lines: [{ ingredient: b, rupees: was, per: 100, unit: unit(b) }] }); // "yes, exactly that": rupees per 100 = paisa per one
    expect((await (await getDb()).select().from(s.ingredients).where(eq(s.ingredients.name, b)))[0].avgCost).toBe(was);
    expect((await part("prices")).done).toBe(2);
    await yes("propose_stock_count", { lines: [{ ingredient: a, qty: 50, unit: unit(a) }] });
    expect((await part("stock")).done).toBe(1);
    const dish = r0.missing[0], lines = [{ ingredient: a, qty: 2, unit: unit(a) }];
    const { d } = await yes("propose_recipe", { items: [{ item: dish, lines }] });
    expect(d.touched?.page).toBe("/admin/recipes"); expect((await part("recipes")).done).toBe(1);
  });
  it("gives sheets that open in Excel, with the shop's own names", async () => {
    for (const w of ["stock", "prices", "recipes"] as const) { const t = await sheet(owner, w); expect(t.startsWith("\uFEFF")).toBe(true); expect(t.split("\r\n").length).toBeGreaterThan(20); }
    expect(await missingData(login(["money.view"])).then((m) => m.parts.map((p) => p.key))).not.toContain("prices");
  });
});

describe("test records", () => {
  it("finds them, says what is not dummy, and removes only what was confirmed", async () => {
    const db = await getDb(), biz = (await db.select().from(s.business))[0].id;
    await db.insert(s.orders).values([order("D-1", today, 400_00, { note: "testing printer" }), order("D-2", today, 900_00, { note: "extra ketchup, latest offer" })]);
    await db.insert(s.suppliers).values({ businessId: biz, name: "Demo Supplier" });
    const f = await suspects(owner), names = f.list.map((x) => x.name).join("|");
    expect(names).toContain("D-1"); expect(names).toContain("Demo Supplier"); expect(names).not.toContain("D-2");
    const ref = (n: string) => f.list.find((x) => x.name.includes(n))!.id.slice(0, 8);
    const { d } = await yes("propose_remove_dummy", { refs: [ref("D-1")] });
    expect(d.touched?.did).toBe("removed");
    expect((await db.select().from(s.orders).where(eq(s.orders.orderNo, "D-1")))[0].status).toBe("voided");
    expect((await db.select().from(s.suppliers).where(eq(s.suppliers.name, "Demo Supplier")))[0].isActive).toBe(true); // not confirmed: stays
    const real = (await db.select().from(s.orders).where(eq(s.orders.orderNo, "D-2")))[0];
    expect((await call("propose_remove_dummy", { refs: [real.id.slice(0, 8)] })).text).toMatch(/^Error/); // a real sale cannot be slipped in
    expect(real.status).toBe("completed");
  });
});

describe("months side by side", () => {
  it("puts all months in one card and marks the ones that are not whole", async () => {
    const db = await getDb(), first = (k: number) => { const d = new Date(`${today.slice(0, 7)}-01T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() - k); return d.toISOString().slice(0, 10); };
    const m2 = first(2), m1 = first(1);
    await db.insert(s.orders).values([order("M-1", addDays(m2, 9), 1000_00), order("M-2", m1, 3000_00), order("M-3", addDays(m1, 5), 1000_00), order("M-4", addDays(m1, 6), 9999_00, { status: "voided" })]);
    const r = await call("periods", { unit: "month" }), b = r.visual!.board!;
    const [x, y] = b.periods;
    expect(x).toMatchObject({ full: false, values: { sales: 1000_00, orders: 1 } }); expect(y).toMatchObject({ full: true, values: { sales: 4000_00, orders: 2, bill: 2000_00 } }); // cancelled ones do not count
    expect(x.label).toMatch(/^[A-Z][a-z]{2,3} \d{4}$/); expect(b.metrics.map((m) => m.label)).toEqual(["Sales", "Profit", "Orders", "Average bill", "Expenses"]);
    expect((await call("periods", { unit: "month" }, login(["report.financial"]))).visual!.board!.metrics.map((m) => m.key)).toEqual(["sales", "orders", "bill"]);
    expect((await call("periods", { unit: "week" })).visual!.board!.periods.length).toBeGreaterThan(4);
  });
});

describe("the website", () => {
  const jpg = `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(4000, 7)]).toString("base64")}`;
  const withPhotos = (args: object, photos: string[], who = owner) => runTool(who, "propose_website_photo", JSON.stringify(args), photos);
  it("puts a sent photo on one item, only after Approve, and brings the first one back", async () => {
    const db = await getDb(), [deal] = (await db.select().from(s.menuItems)).filter((i) => /^deal 1\b/i.test(i.name)), img = async () => imageOf((await loadPublicMenu()).items.find((i) => i.id === deal.id)!), first = await img();
    const r = await withPhotos({ item: deal.name, photo: 2 }, ["data:image/jpeg;base64,AAAA", jpg]);
    expect(r.card!.image).toMatch(/^\/api\/uploads\/.+\.jpg$/); clearMenuCache(); expect(await img()).toBe(first);
    const name = r.card!.image!.split("/").pop()!, get = async () => (await photoRoute(new Request("http://x"), { params: Promise.resolve({ name }) })).status;
    expect(await get()).toBe(404); // not approved yet: nobody outside sees it
    const d = await decide(owner, r.card!.id, true); expect(d).toMatchObject({ ok: true, touched: { page: "/", image: `/api/photo/${name}` } });
    expect(await img()).toBe(`/api/photo/${name}`); expect(await get()).toBe(200);
    await db.update(s.menuItems).set({ name: deal.name, updatedAt: new Date() }).where(eq(s.menuItems.id, deal.id)); clearMenuCache(); // what the shop PC's sync does
    expect(await img()).toBe(`/api/photo/${name}`);
    const back = await withPhotos({ item: deal.name, original: true }, []); await decide(owner, back.card!.id, true); expect(await img()).toBe(first); expect(await get()).toBe(404);
  });
  it("asks when there is no photo, and refuses what is not one", async () => {
    const n = items.find((i) => /^deal 2\b/i.test(i.name))!.name;
    expect((await withPhotos({ item: n, photo: 1 }, [])).text).toMatch(/ask for the new photo/);
    expect((await withPhotos({ item: n }, [jpg, jpg])).text).toMatch(/which photo/);
    expect((await withPhotos({ item: n, photo: 1 }, [`data:image/png;base64,${Buffer.from("<script>".repeat(900)).toString("base64")}`])).text).toMatch(/could not be read/);
    expect((await withPhotos({ item: n, photo: 1 }, [jpg], login(["menu.manage"]))).text).toMatch(/may not/);
  });
  it("keeps the photo of a deal that gets a new name", async () => {
    const it2 = items.find((i) => /^deal 2\b/i.test(i.name))!;
    await yes("propose_menu_edit", { item: it2.name, newName: "Family Box" });
    expect(imageOf((await loadPublicMenu()).items.find((i) => i.id === it2.id)!)).toBe("/deals/v2/deal-2.jpg");
  });
  it("puts the chosen deal under Popular, and goes back to sales", async () => {
    const look = async () => JSON.parse((await call("website_look", {})).text) as { popularCards: string[]; popularChosenBy: string }, five = items.find((i) => /^deal 5\b/i.test(i.name))!.name, before = await look();
    await yes("propose_website_popular", { items: [five] });
    expect(await look()).toMatchObject({ popularChosenBy: "the owner" }); expect((await look()).popularCards[0]).toBe(five); expect((await look()).popularCards).toHaveLength(3);
    await yes("propose_website_popular", { automatic: true }); expect((await look()).popularCards).toEqual(before.popularCards);
  });
});

describe("a plan", () => {
  const steps = [{ when: "31 Dec", what: "Put the deal on the menu" }, { when: "1 Jan", who: "Cashier", what: "Offer it with every Zinger" }], base = { title: "New Year deal", goal: "Sell more broast on New Year", steps, checks: ["More than 50 orders a day"] };
  it("works out the money of a deal from the menu, and warns about a bad price", async () => {
    const [x, y] = items.filter((i) => i.basePrice > 100_00).slice(0, 2), apart = x.basePrice * 2 + y.basePrice, offer = (price: number) => ({ ...base, offers: [{ name: "Box", price, items: [{ item: x.name, qty: 2 }, { item: y.name, qty: 1 }] }] });
    const good = await call("plan", offer(Math.round(apart * 0.85 / 100))), o = good.visual!.plan!.offers[0];
    expect(o).toMatchObject({ apart, off: 15 }); expect(o.items[0]).toMatchObject({ qty: 2, price: x.basePrice * 2 }); expect(good.card).toBeUndefined(); expect(planLines(good.visual!.plan!).join()).toContain("Offer it with every Zinger");
    expect((await call("plan", offer(apart / 100 + 50))).text).toMatch(/not cheaper/); expect((await call("plan", offer(Math.round(apart * 0.5 / 100)))).text).toMatch(/very big discount/);
    expect((await call("plan", { ...base, offers: [{ name: "Box", price: 500, items: [{ item: "Pizza Sushi", qty: 1 }] }] })).text).toMatch(/^Error/);
  });
  it("can be a plan without a deal", async () => { expect((await call("plan", base)).visual!.plan!.offers).toEqual([]); });
});

describe("the shop's background", () => {
  const text = `Rent is 75,000 a month. ${"Suppliers and staff are described here. ".repeat(12)}`, learn = (who = owner, file: { name: string; text: string } | null = { name: "notes.txt", text }) => runTool(who, "propose_shop_notes", JSON.stringify({ about: ["Rent and suppliers"] }), [], file);
  it("is learned only after Approve, replaced by a newer one, and can be taken away", async () => {
    const one = await learn(); expect(await shopNotes(owner)).toBeNull();
    expect(await decide(owner, one.card!.id, true)).toMatchObject({ ok: true }); expect((await shopNotes(owner))!.text).toContain("75,000");
    const two = await learn(owner, { name: "new.txt", text: text.replace("75,000", "80,000") }); expect(two.card!.warnings.join()).toMatch(/notes\.txt/); await decide(owner, two.card!.id, true); expect((await shopNotes(owner))!.text).toContain("80,000");
    const off = await call("propose_shop_notes", { remove: true }); await decide(owner, off.card!.id, true); expect(await shopNotes(owner)).toBeNull();
  });
  it("needs a text, and stays hidden from a login that may not see salaries", async () => {
    expect((await learn(owner, null)).text).toMatch(/paste the text/);
    await decide(owner, (await learn()).card!.id, true);
    expect(await shopNotes(login(["report.financial", "settings.business"]))).toBeNull(); expect((await learn(login(["settings.business"]))).text).toMatch(/may not/);
  });
});
