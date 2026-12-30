import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const dir = mkdtempSync(path.join(tmpdir(), "crsp-watch-"));
vi.hoisted(() => { process.env.DATABASE_URL = ""; process.env.POSTGRES_URL = ""; process.env.SYNC_KEY = ""; process.env.CRSP_NO_SEED = ""; });
vi.mock("server-only", () => ({}));

import type { Session } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import { SEED_IDS } from "@/lib/db/seed";
import { businessDate } from "@/lib/domain/dates";
import { addDays } from "@/lib/queries/dashboard";
import { watch } from "./watch";

const login = (deny: string[] = []) => ({ staffId: SEED_IDS.staff.owner, branchId: SEED_IDS.branch, can: (p: string) => !deny.includes(p) }) as unknown as Session;
const today = businessDate(), day = (k: number) => addDays(today, -k);
type Order = typeof s.orders.$inferInsert;
let orders: Order[] = [];

beforeAll(async () => {
  process.env.PGLITE_DIR = path.join(dir, "db");
  const db = await getDb();
  const [till] = await db.select().from(s.terminals).limit(1), items = await db.select().from(s.menuItems).limit(2);
  let no = 0;
  const put = (d: string, hour: number, minute: number, more: Partial<Order> = {}): Order => ({ id: crypto.randomUUID(), branchId: SEED_IDS.branch, terminalId: till.id, createdBy: SEED_IDS.staff.cashier, orderNo: `W-${++no}`, type: "takeaway", status: "completed", businessDate: d, subtotal: 1000_00, total: 1000_00, amountPaid: 1000_00, createdAt: new Date(`${d}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00+05:00`), ...more });
  // five normal weeks: every hour from 5 to 9 pm four orders, a quarter of an hour apart
  for (let k = 35; k >= 1; k--) for (let h = 17; h <= 21; h++) for (let q = 0; q < 4; q++) {
    if (k === 3 && h === 19) continue; // nobody punched for an hour
    if (k === 5 && h > 17 && q > 0) continue; // a weak day
    orders.push(put(day(k), h, q * 15, k === 2 && h === 18 ? { status: "voided", voidedBy: SEED_IDS.staff.cashier } : k === 4 && h < 19 ? { discountTotal: 300_00 } : {}));
  }
  orders.push(put(day(1), 21, 46)); // one minute after the last one, same thing again
  orders.push(put(day(6), 20, 5, { status: "open", amountPaid: 0, total: 777_00 }));
  await db.insert(s.orders).values(orders);
  await db.insert(s.orderItems).values(orders.map((o, i) => ({ orderId: o.id!, itemId: items[o.businessDate < day(7) && i % 3 === 0 ? 1 : 0].id, nameSnapshot: "x", quantity: 1, unitPrice: o.total!, lineTotal: o.total! })));
  await db.insert(s.shifts).values({ branchId: SEED_IDS.branch, terminalId: till.id, staffId: SEED_IDS.staff.cashier, status: "closed", openedAt: new Date(`${day(2)}T12:00:00+05:00`), closedAt: new Date(`${day(2)}T23:00:00+05:00`), countedCash: 0, expectedCash: 500_00, overShort: -500_00 });
}, 60_000);
afterAll(() => { rmSync(dir, { recursive: true, force: true }); orders = []; });

describe("the watch over the shop", () => {
  it("learns what is normal and finds what is not", async () => {
    const w = await watch(login()), all = w.findings.map((f) => `${f.title} | ${f.detail}`).join("\n");
    expect(w.normal?.ordersPerDay).toBe(20); expect(w.normal?.averageBill).toBe("Rs 1,000");
    expect(all).toMatch(/no order punched at 7 pm/);
    expect(all).toMatch(/1 order may be punched twice.*60 seconds apart/);
    expect(all).toMatch(/4 orders cancelled, worth Rs 4,000/);
    expect(all).toMatch(/in discounts/);
    expect(all).toMatch(/1 old order never closed.*Rs 777/);
    expect(all).toMatch(/short by Rs 500/);
    expect(all).toMatch(/sales \d+% below normal/);
    expect(all).toMatch(/has stopped selling/);
  });
  it("finds nothing wrong in normal weeks", async () => {
    const w = await watch(login(), { from: day(14), to: day(8) });
    expect(w.findings.filter((f) => !/may be punched twice|short by/.test(f.title))).toEqual([]);
  });
  it("keeps cash and clock-outs from a login that may not see them", async () => {
    expect((await watch(login(["report.financial"]))).findings.some((f) => /short by|open for/.test(f.title))).toBe(false);
  });
});
