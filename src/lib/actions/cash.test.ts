import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
vi.hoisted(() => { process.env.DATABASE_URL = ""; process.env.POSTGRES_URL = ""; process.env.SYNC_KEY = ""; process.env.PGLITE_DIR = "memory://"; });
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", () => ({ after: () => {} }));
const c = vi.hoisted(() => ({ s: null as unknown }));
vi.mock("@/lib/auth/session", () => ({ PermissionError: class extends Error {}, getSession: async () => c.s, requirePermission: async () => c.s, readOverride: async () => null }));
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import { SEED_IDS } from "@/lib/db/seed";
import { cashMistake } from "@/lib/domain/payments";
import { createOrder } from "./orders";
import { applyOrderEdit } from "./order-items-edit";

describe("cash typed wrong", () => {
  let item: { id: string; price: number };
  const pay = (tendered: number, clientId = crypto.randomUUID(), amount = item.price) => ({ clientId, type: "takeaway", discount: null, lines: [{ itemId: item.id, quantity: 1, modifierIds: [] }], payments: [{ method: "cash", amount, tendered }] });
  const saved = async (id: string) => (await (await getDb()).select().from(s.orders).where(eq(s.orders.id, id))).length;
  beforeAll(async () => {
    const db = await getDb(), [t] = await db.select().from(s.terminals).limit(1);
    c.s = { staffId: SEED_IDS.staff.owner, name: "O", roleKey: "owner", roleName: "Owner", discountLimitBps: 0, branchId: SEED_IDS.branch, branchName: "Main", terminalId: t.id, terminalName: t.name, kind: "pos", permissions: [], can: () => true };
    await db.insert(s.shifts).values({ branchId: SEED_IDS.branch, terminalId: t.id, staffId: SEED_IDS.staff.owner, openingFloat: 500000 });
    const [m] = await db.select().from(s.menuItems).where(and(eq(s.menuItems.name, "Simple Fries (Large)")));
    item = { id: m.id, price: m.basePrice };
  });

  it("is told from real notes", () => {
    expect(cashMistake(53_000, 300_100_000)).toMatch(/3,001,000/);
    for (const [due, given] of [[53_000, 53_000], [15_000, 500_000], [520_000, 1_000_000], [53_000, 100_000]]) expect(cashMistake(due, given)).toBeNull();
    expect(cashMistake(200_000, 1_000_000, 2)).toBeNull(); expect(cashMistake(200_000, 1_300_000, 2)).not.toBeNull();
  });
  it("saves no order; the right cash does", async () => {
    const id = crypto.randomUUID(), bad = await createOrder(pay(300_100_000, id));
    expect(bad).toMatchObject({ ok: false }); expect((bad as { error: string }).error).toMatch(/Check the cash/); expect(await saved(id)).toBe(0);
    expect(await createOrder(pay(500_000, id, 500_000))).toMatchObject({ ok: true }); expect(await saved(id)).toBe(1);
  });
  it("is stopped when an order is edited too", async () => {
    const id = crypto.randomUUID(); expect(await createOrder(pay(500_000, id, 500_000))).toMatchObject({ ok: true });
    const [l] = await (await getDb()).select().from(s.orderItems).where(eq(s.orderItems.orderId, id)), more = { keep: [{ orderItemId: l.id, quantity: 2 }], add: [] };
    expect(await applyOrderEdit(id, more, { method: "cash", tendered: 300_100_000 })).toMatchObject({ ok: false, error: expect.stringMatching(/Check the cash/) });
    expect(await applyOrderEdit(id, more, { method: "cash", tendered: 100_000 })).toMatchObject({ ok: true });
  });
});
