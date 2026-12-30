import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const dir = mkdtempSync(path.join(tmpdir(), "crsp-restock-"));
vi.hoisted(() => { process.env.DATABASE_URL = ""; process.env.POSTGRES_URL = ""; process.env.SYNC_KEY = ""; process.env.CRSP_NO_SEED = ""; });
vi.mock("server-only", () => ({}));

import type { Session } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import { SEED_IDS } from "@/lib/db/seed";
import { businessDate } from "@/lib/domain/dates";
import { addDays } from "@/lib/queries/dashboard";
import { lasts, restock, sizeOf, usage } from "./restock";
import { watch } from "./watch";

const day = (k: number) => addDays(businessDate(), -k), B = SEED_IDS.branch;
const BOTTLE = "Soft drink bottle 350 ml", CAN = "Soft drink can 250 ml";
const id: Record<string, string> = {};

beforeAll(async () => {
  process.env.PGLITE_DIR = path.join(dir, "db");
  const db = await getDb();
  const [till] = await db.select().from(s.terminals).limit(1), items = await db.select().from(s.menuItems), ings = await db.select().from(s.ingredients);
  for (const i of ings) id[i.name] = i.id;
  const bottle = items.find((i) => i.name === "Soft Drink (Bottle 350 ml)")!, can = items.find((i) => i.name === "Soft Drink (Can 250 ml)")!;
  for (const n of [BOTTLE, CAN]) await db.insert(s.ingredientStock).values({ branchId: B, ingredientId: id[n], quantity: n === CAN ? "-6" : "40" }).onConflictDoUpdate({ target: [s.ingredientStock.branchId, s.ingredientStock.ingredientId], set: { quantity: n === CAN ? "-6" : "40" } });
  // 28 days: 10 bottles a day from sales only (nothing taken off the stock), and 4 cans a day that were taken off it
  const orders = Array.from({ length: 28 }, (_, k) => ({ id: crypto.randomUUID(), branchId: B, terminalId: till.id, createdBy: SEED_IDS.staff.cashier, orderNo: `R-${k}`, type: "takeaway" as const, status: "completed" as const, businessDate: day(k + 1), subtotal: 100000, total: 100000, amountPaid: 100000, createdAt: new Date(`${day(k + 1)}T19:00:00+05:00`) }));
  await db.insert(s.orders).values(orders);
  await db.insert(s.orderItems).values(orders.flatMap((o) => [{ orderId: o.id, itemId: bottle.id, nameSnapshot: bottle.name, quantity: 10, unitPrice: 10000, lineTotal: 100000 }, { orderId: o.id, itemId: bottle.id, nameSnapshot: bottle.name, quantity: 5, isVoided: true, unitPrice: 10000, lineTotal: 0 }, { orderId: o.id, itemId: can.id, nameSnapshot: can.name, quantity: 4, unitPrice: 12000, lineTotal: 48000 }]));
  await db.insert(s.stockMovements).values(orders.map((o) => ({ branchId: B, ingredientId: id[CAN], type: "sale" as const, quantity: "-4", orderId: o.id, createdAt: o.createdAt })));
}, 60_000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("goods that arrive", () => {
  it("reads sizes the way people write them", () => {
    expect([sizeOf("350ml"), sizeOf("1.5 litre"), sizeOf("1 L"), sizeOf("Soft drink bottle 1.5 L"), sizeOf("cold drink")]).toEqual([350, 1500, 1000, 1500, null]);
  });
  it("does not choose a size by itself", async () => {
    const r = await restock(B, { item: "cold drink", quantity: 40 }, true);
    expect(r.found).toBeGreaterThan(3); expect(r.stillToAsk?.join()).toMatch(/size/); expect(r.stillToAsk?.join()).toMatch(/cartons/);
  });
  it("40 cartons of 24 bottles against what is really sold", async () => {
    const r = await restock(B, { item: "cold drink", size: "350 ml", quantity: 40, perPack: 24 }, true), x = r.items![0];
    expect(r.items).toHaveLength(1); expect(r.arrivedInAll).toBe(960); expect(r.stillToAsk).toEqual([]);
    expect(x.goesOutPerDay).toBe(10); // the cancelled bottles do not count
    expect(x.theNewGoodsAlone?.days).toBe(96); expect(x.newAndPresentTogether?.days).toBe(100);
    expect(x.careful.join()).toMatch(/probably too high/); expect(x.careful.join()).toMatch(/two months/);
  });
  it("takes the stock record when sales are taken off it, and notices goods that were never entered", async () => {
    const x = (await restock(B, { item: "cold drink", size: "250ml", quantity: 40, perPack: 1 }, true)).items![0];
    expect(x.goesOutPerDay).toBe(4); expect(x.workedOutFrom).toBe("stock record"); expect(x.newAndPresentTogether?.days).toBe(10); expect(x.careful.join()).toMatch(/below zero/);
    const w = await watch({ staffId: SEED_IDS.staff.owner, branchId: B, can: () => true } as unknown as Session);
    expect(w.findings.map((f) => f.title).join()).toMatch(/can 250 ml is still selling, but the record says none is left/);
  });
  it("says nothing it cannot know", async () => {
    const x = (await restock(B, { item: "Mineral water", quantity: 48 }, false)).items![0];
    expect(x.goesOutPerDay).toBe(0); expect(x.theNewGoodsAlone).toBeNull(); expect(x.careful.join()).toMatch(/nobody can say/);
    expect((await restock(B, { item: "zzz" }, true)).found).toBe(0);
    expect(lasts(100, [])).toBeNull(); expect((await usage(B, [])).size).toBe(0);
  });
  it("gives a range from a busy to a quiet week", () => {
    const l = lasts(140, [...Array(14).fill(5), ...Array(14).fill(15)])!;
    expect([l.soonest, l.days, l.latest]).toEqual([9, 14, 28]);
  });
});
