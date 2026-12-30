import "server-only";
import { and, between, eq, ilike, inArray, notInArray, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { Session } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import { formatPKR } from "@/lib/domain/money";
import { maskPhone, maskText } from "./office";
import { changeless, rupees, span, type Chart, type Visual } from "./visuals";

/**
 * Any question about sales that no ready-made report answers: the AI chooses how to group, filter and sort; the database does the sums.
 * It can only pick from these lists. It never writes SQL, so it cannot reach another table, another branch or change anything.
 */
export const GROUPS = ["date", "month", "weekday", "hour", "item", "category", "size", "order_type", "payment", "cashier", "customer"] as const;
type Group = (typeof GROUPS)[number];
export const analyseArgs = {
  groupBy: z.array(z.enum(GROUPS)).max(2).describe("How to split the figures; one or two. Empty = one total"),
  item: z.string().max(60).optional().describe("Only these items (part of the name)"), category: z.string().max(60).optional(),
  withItem: z.string().max(60).optional().describe("Only orders that contain this item. With groupBy item: what people buy together with it"),
  orderType: z.string().max(30).optional().describe("dine_in, takeaway, delivery"), customer: z.string().max(60).optional().describe("Name, or phone digits"), cashier: z.string().max(60).optional(),
  weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional().describe("0 = Sunday … 6 = Saturday"), hourFrom: z.number().int().min(0).max(23).optional(), hourTo: z.number().int().min(0).max(23).optional().describe("Last hour, included"),
  minOrderRupees: z.number().min(0).optional(), sortBy: z.enum(["sales", "orders", "units", "averageOrder", "margin", "label"]).optional().describe("Default sales, with withItem orders; label = in order of time or name"), lowestFirst: z.boolean().optional(), limit: z.number().int().min(1).max(60).optional(),
};
export type AnalyseArgs = z.infer<z.ZodObject<typeof analyseArgs>> & { from: string; to: string };
const WEEK = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const n = (v: unknown) => Number(v ?? 0);
const like = (q: string) => `%${q.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const TIMED: Group[] = ["date", "month", "weekday", "hour"];

export async function analyse(session: Session, a: AnalyseArgs): Promise<{ data: object; visual?: Visual } | { problem: string }> {
  const db = await getDb(), groups = [...new Set(a.groupBy)], has = (g: Group) => groups.includes(g);
  const byLine = has("item") || has("category") || has("size") || !!a.item || !!a.category, byPayment = has("payment");
  if (byLine && byPayment) return { problem: "Payment cannot be split by item: one payment covers the whole order. Ask for them separately." };
  const o = s.orders, l = s.orderItems, hour = sql`extract(hour from ${o.createdAt} at time zone 'Asia/Karachi')::int`, dow = sql`extract(dow from ${o.businessDate})::int`;
  const key: Record<Group, SQL> = {
    date: sql`${o.businessDate}::text`, month: sql`to_char(${o.businessDate}, 'YYYY-MM')`, weekday: sql`${dow}::text`, hour: sql`lpad(${hour}::text, 2, '0')`, item: sql`${l.nameSnapshot}`, category: sql`${s.categories.name}`, size: sql`coalesce(${l.sizeName}, 'no size')`,
    order_type: sql`${o.type}::text`, payment: sql`${s.payments.method}::text`, cashier: sql`coalesce(${s.staff.fullName}, 'unknown')`, customer: sql`coalesce(${s.customers.name}, ${o.customerName}, '') || '|' || coalesce(${s.customers.phone}, '')`,
  };
  const digits = a.customer?.replace(/\D/g, "") ?? "";
  const where = and(eq(o.branchId, session.branchId), between(o.businessDate, a.from, a.to), notInArray(o.status, ["voided", "held"]), byLine ? eq(l.isVoided, false) : undefined,
    a.item ? ilike(l.nameSnapshot, like(a.item)) : undefined, a.category ? ilike(s.categories.name, like(a.category)) : undefined, a.orderType ? sql`${o.type}::text = ${a.orderType}` : undefined,
    a.withItem ? sql`exists (select 1 from order_items w where w.order_id = ${o.id} and not w.is_voided and w.name_snapshot ilike ${like(a.withItem)})` : undefined, a.withItem && has("item") ? sql`${l.nameSnapshot} not ilike ${like(a.withItem)}` : undefined,
    a.customer ? or(ilike(s.customers.name, like(a.customer)), ilike(o.customerName, like(a.customer)), digits.length >= 3 ? ilike(s.customers.phone, like(digits)) : undefined) : undefined, a.cashier ? ilike(s.staff.fullName, like(a.cashier)) : undefined,
    a.weekdays?.length ? inArray(dow, a.weekdays) : undefined, a.hourFrom !== undefined && a.hourTo !== undefined && a.hourFrom > a.hourTo ? or(sql`${hour} >= ${a.hourFrom}`, sql`${hour} <= ${a.hourTo}`) : and(a.hourFrom !== undefined ? sql`${hour} >= ${a.hourFrom}` : undefined, a.hourTo !== undefined ? sql`${hour} <= ${a.hourTo}` : undefined),
    a.minOrderRupees ? sql`${o.total} >= ${Math.round(a.minOrderRupees * 100)}` : undefined);
  const amount = byLine ? sql`sum(${l.lineTotal})` : byPayment ? sql`sum(${s.payments.amount})` : sql`sum(${o.total})`;
  const zero = sql`sum(0)`; // a bare 0 in ORDER BY would mean "column 0"
  const measures = { sales: sql`coalesce(${amount}, 0)`, orders: sql`count(distinct ${o.id})`, days: sql`count(distinct ${o.businessDate})`, units: byLine ? sql`coalesce(sum(${l.quantity}), 0)` : zero, cost: byLine ? sql`coalesce(sum(${l.costSnapshot} * ${l.quantity}), 0)` : zero, discount: byLine || byPayment ? zero : sql`coalesce(sum(${o.discountTotal}), 0)` };
  const query = (split: boolean) => {
    let q = db.select({ a: split && groups[0] ? key[groups[0]] : sql`''`, b: split && groups[1] ? key[groups[1]] : sql`''`, ...measures, found: sql`count(*) over ()` }).from(o)
      .leftJoin(s.customers, eq(s.customers.id, o.customerId)).leftJoin(s.staff, eq(s.staff.id, o.createdBy)).$dynamic();
    if (byLine) q = q.innerJoin(l, eq(l.orderId, o.id)).innerJoin(s.menuItems, eq(s.menuItems.id, l.itemId)).innerJoin(s.categories, eq(s.categories.id, s.menuItems.categoryId));
    if (byPayment) q = q.innerJoin(s.payments, and(eq(s.payments.orderId, o.id), sql`${s.payments.status}::text <> 'refunded'`));
    q = q.where(where);
    if (!split || !groups.length) return q;
    const sort = a.sortBy ?? (groups.every((g) => TIMED.includes(g)) ? "label" : a.withItem && has("item") ? "orders" : "sales"), dir = a.lowestFirst || sort === "label" ? sql`asc` : sql`desc`;
    const by = { sales: measures.sales, orders: measures.orders, units: measures.units, margin: sql`${measures.sales} - ${measures.cost}`, averageOrder: sql`${measures.sales} / greatest(${measures.orders}, 1)`, label: sql`1` }[sort];
    return q.groupBy(sql`1`, sql`2`).orderBy(sql`${by} ${dir}`, sql`1`, sql`2`).limit(a.limit ?? 40);
  };
  const [[all], rows] = await Promise.all([query(false), groups.length ? query(true) : Promise.resolve([])]);
  const costs = byLine && session.can("report.financial");
  const name = (g: Group | undefined, v: unknown) => {
    const t = String(v ?? "");
    if (g === "weekday") return WEEK[n(t)];
    if (g === "hour") return `${n(t) % 12 || 12}${n(t) < 12 ? "am" : "pm"}`;
    if (g === "customer") { const [who, phone] = t.split("|"); return `${maskText(who)} ${maskPhone(phone)}`.trim() || "(no customer saved)"; }
    return t.replace(/_/g, " ");
  };
  const figures = (r: typeof all) => ({ sales: formatPKR(n(r.sales)), orders: n(r.orders), units: byLine ? n(r.units) : undefined, averageOrder: byLine ? undefined : formatPKR(Math.round(n(r.sales) / Math.max(1, n(r.orders)))), margin: costs ? formatPKR(n(r.sales) - n(r.cost)) : undefined, discounts: n(r.discount) ? formatPKR(n(r.discount)) : undefined });
  // A weekday or an hour comes up many times in a period: its fair figure is per day it happened
  const perDay = groups.length === 1 && (groups[0] === "weekday" || groups[0] === "hour");
  const list = rows.map((r) => ({ label: [name(groups[0], r.a), groups[1] && name(groups[1], r.b)].filter(Boolean).join(" · "), r }));
  const data = { from: a.from, to: a.to, note: byLine ? "sales = line totals of these items; tax and discounts on the whole order are not in it" : "sales = order totals with tax", total: figures(all), rows: list.map(({ label, r }) => ({ [groups.join(" / ")]: label, ...figures(r), days: perDay ? n(r.days) : undefined, salesPerDay: perDay ? formatPKR(Math.round(n(r.sales) / Math.max(1, n(r.days)))) : undefined })), moreRows: Math.max(0, n(rows[0]?.found) - rows.length) || undefined };
  if (!n(all.orders)) return { data };
  const units = byLine && a.sortBy === "units", avg = a.sortBy === "averageOrder" && !byLine, byOrders = a.sortBy === "orders" || (!a.sortBy && !!a.withItem && has("item")), timed = groups.length === 1 && TIMED.includes(groups[0]);
  const value = (r: typeof all) => (units ? n(r.units) : byOrders ? n(r.orders) : avg ? Math.round(n(r.sales) / Math.max(1, n(r.orders))) : perDay ? Math.round(n(r.sales) / Math.max(1, n(r.days))) : n(r.sales));
  const chart: Chart | null = list.length > 1 ? { title: `${units ? "Units" : byOrders ? "Orders" : avg ? "Average order" : perDay ? "Average sales per day" : "Sales"} by ${groups.join(" and ").replace(/_/g, " ")}`, kind: timed ? "columns" : "bars", money: !units && !byOrders, names: ["Amount"], points: list.slice(0, timed ? 62 : 8).map(({ label, r }) => ({ label: groups[0] === "weekday" && timed ? label.slice(0, 3) : groups[0] === "date" && timed ? label.slice(5).split("-").reverse().join("/") : label, a: value(r) })) } : null;
  const what = [a.item, a.category, a.withItem && `orders with ${a.withItem}`, a.customer, a.cashier, a.orderType?.replace(/_/g, " ")].filter(Boolean).join(", ");
  return { data, visual: { title: what ? `Sales: ${what}` : "Sales analysis", period: span(a.from, a.to), href: `/admin/reports?from=${a.from}&to=${a.to}`, tiles: [changeless("Sales", rupees(n(all.sales))), changeless("Orders", n(all.orders).toLocaleString("en-PK")), byLine ? changeless("Units sold", n(all.units).toLocaleString("en-PK")) : changeless("Average order", rupees(Math.round(n(all.sales) / Math.max(1, n(all.orders)))))], charts: chart ? [chart] : [] } };
}
