import "server-only";
import { and, between, desc, eq, inArray, notInArray, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";

export const addDays = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
const n = (v: unknown) => Number(v ?? 0);

/** First business day that has an order (the "since day one" start of the range filter). */
export async function firstOrderDate(branchIds: string[]): Promise<string | null> {
  const db = await getDb();
  const [r] = await db.select({ d: sql<string | null>`min(${s.orders.businessDate})` }).from(s.orders).where(inArray(s.orders.branchId, branchIds));
  return r?.d ? String(r.d).slice(0, 10) : null;
}

/**
 * Dashboard for the business days from..to (inclusive). Everything is summed in the database:
 * a range of many months never loads every order into the app.
 */
export async function loadDashboard(branchIds: string[], from: string, to: string = from) {
  const db = await getDb();
  const live = (a: string, b: string) => and(inArray(s.orders.branchId, branchIds), between(s.orders.businessDate, a, b), notInArray(s.orders.status, ["voided", "held"]));
  const where = live(from, to);
  const len = daysBetween(from, to) + 1;
  const prevFrom = addDays(from, -len), prevTo = addDays(from, -1); // the same number of days just before, to compare with
  const hourExpr = sql<number>`extract(hour from ${s.orders.createdAt} at time zone 'Asia/Karachi')::int`;

  const [[tot], [prev], byHourRows, byDayRows, typeRows, topRows, methodRows, stock, pendingPay, held, openDel] = await Promise.all([
    db.select({ sales: sql<number>`coalesce(sum(${s.orders.total}),0)`, orders: sql<number>`count(*)`, tax: sql<number>`coalesce(sum(${s.orders.taxTotal}),0)` }).from(s.orders).where(where),
    db.select({ sales: sql<number>`coalesce(sum(${s.orders.total}),0)`, orders: sql<number>`count(*)` }).from(s.orders).where(live(prevFrom, prevTo)),
    db.select({ h: hourExpr, sales: sql<number>`sum(${s.orders.total})`, orders: sql<number>`count(*)` }).from(s.orders).where(where).groupBy(hourExpr),
    len > 1 ? db.select({ d: s.orders.businessDate, sales: sql<number>`sum(${s.orders.total})`, orders: sql<number>`count(*)` }).from(s.orders).where(where).groupBy(s.orders.businessDate).orderBy(s.orders.businessDate) : Promise.resolve([]),
    db.select({ t: s.orders.type, value: sql<number>`sum(${s.orders.total})`, orders: sql<number>`count(*)` }).from(s.orders).where(where).groupBy(s.orders.type),
    db.select({ name: s.orderItems.nameSnapshot, qty: sql<number>`sum(${s.orderItems.quantity})`, revenue: sql<number>`sum(${s.orderItems.lineTotal})` })
      .from(s.orderItems).innerJoin(s.orders, eq(s.orders.id, s.orderItems.orderId)).where(and(where, eq(s.orderItems.isVoided, false)))
      .groupBy(s.orderItems.nameSnapshot).orderBy(desc(sql`sum(${s.orderItems.quantity})`)).limit(8),
    db.select({ m: s.payments.method, value: sql<number>`sum(${s.payments.amount})` })
      .from(s.payments).innerJoin(s.orders, eq(s.orders.id, s.payments.orderId)).where(and(where, sql`${s.payments.status} <> 'refunded'`)).groupBy(s.payments.method),
    db.select({ q: s.ingredientStock.quantity, r: s.ingredientStock.reorderLevel }).from(s.ingredientStock).where(inArray(s.ingredientStock.branchId, branchIds)),
    db.select({ c: sql<number>`count(*)` }).from(s.payments).where(and(inArray(s.payments.branchId, branchIds), eq(s.payments.status, "pending_verification"))),
    db.select({ c: sql<number>`count(*)` }).from(s.orders).where(and(inArray(s.orders.branchId, branchIds), eq(s.orders.status, "held"))),
    db.select({ c: sql<number>`count(*)` }).from(s.deliveries).where(and(inArray(s.deliveries.branchId, branchIds), inArray(s.deliveries.status, ["unassigned", "assigned", "picked"]))),
  ]);

  const sales = n(tot?.sales), orders = n(tot?.orders);
  const byHour = Array.from({ length: 24 }, (_, h) => ({ hour: h, label: `${h % 12 || 12}${h < 12 ? "a" : "p"}`, sales: 0, orders: 0 }));
  for (const r of byHourRows) { const b = byHour[n(r.h) % 24]; b.sales = n(r.sales); b.orders = n(r.orders); }
  const first = byHour.findIndex((b) => b.orders), last = byHour.findLastIndex((b) => b.orders);
  const hours = first < 0 ? byHour.slice(10, 23) : byHour.slice(Math.max(0, Math.min(first, 10)), Math.min(24, Math.max(last, 22) + 1));
  const days = byDayRows.map((r) => ({ date: String(r.d).slice(0, 10), label: String(r.d).slice(5, 10).split("-").reverse().join("/"), sales: n(r.sales), orders: n(r.orders) }));

  return {
    from, to, days: len,
    sales, orders, aov: orders ? Math.round(sales / orders) : 0, tax: n(tot?.tax),
    prevSales: n(prev?.sales), prevOrders: n(prev?.orders),
    /** kept for the daily e-mail summary */
    yesterday: n(prev?.sales),
    hours, daily: days,
    top: topRows.map((r) => ({ name: r.name, qty: n(r.qty), revenue: n(r.revenue) })),
    methods: methodRows.map((r) => ({ name: r.m.replace("_", " "), value: n(r.value) })).filter((m) => m.value > 0).sort((a, b) => b.value - a.value),
    types: typeRows.map((r) => ({ name: r.t.replace("_", " "), value: n(r.value), orders: n(r.orders) })).sort((a, b) => b.orders - a.orders),
    alerts: { lowStock: stock.filter((x) => Number(x.q) <= Number(x.r)).length, pendingPayments: n(pendingPay[0]?.c), held: n(held[0]?.c), openDeliveries: n(openDel[0]?.c) },
  };
}

export type DashboardData = Awaited<ReturnType<typeof loadDashboard>>;

/** The same dashboard with every rupee figure removed, for people who must not see money (sent to the browser like this). */
export function withoutMoney(d: DashboardData) {
  return {
    ...d, sales: 0, aov: 0, tax: 0, prevSales: 0, yesterday: 0,
    hours: d.hours.map((h) => ({ ...h, sales: 0 })), daily: d.daily.map((x) => ({ ...x, sales: 0 })),
    top: d.top.map((t) => ({ ...t, revenue: 0 })), methods: [], types: d.types.map((t) => ({ ...t, value: 0 })),
  };
}
