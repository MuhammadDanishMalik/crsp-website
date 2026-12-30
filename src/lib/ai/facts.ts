import "server-only";
import { and, asc, between, desc, eq, gt, gte, inArray, lt, lte, notInArray, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import { businessDate } from "@/lib/domain/dates";
import { eachDay } from "./match";

/** Questions the assistant asks the database. Everything is summed in SQL; money is paisa. */
const n = (v: unknown) => Number(v ?? 0);
export const startOf = (d: string) => new Date(`${d}T00:00:00+05:00`);
export const endOf = (d: string) => new Date(`${d}T23:59:59.999+05:00`);
const karachiDay = (col: typeof s.stockMovements.createdAt | typeof s.purchaseOrders.createdAt | typeof s.refunds.createdAt) => sql<string>`to_char(${col} at time zone 'Asia/Karachi', 'YYYY-MM-DD')`;
const live = (branchId: string, from: string, to: string) => and(eq(s.orders.branchId, branchId), between(s.orders.businessDate, from, to), notInArray(s.orders.status, ["voided", "held"]));

/** Same formula as the Accounts page (loadPnl), one row per day. */
export async function dailyProfit(branchId: string, from: string, to: string) {
  const db = await getDb();
  const [sales, cost, refunds, expenses] = await Promise.all([
    db.select({ d: s.orders.businessDate, orders: sql`count(*)`, net: sql`sum(${s.orders.total} - ${s.orders.taxTotal})` }).from(s.orders).where(live(branchId, from, to)).groupBy(s.orders.businessDate),
    db.select({ d: s.orders.businessDate, c: sql`sum(${s.orderItems.costSnapshot} * ${s.orderItems.quantity})` }).from(s.orderItems).innerJoin(s.orders, eq(s.orders.id, s.orderItems.orderId)).where(and(live(branchId, from, to), eq(s.orderItems.isVoided, false))).groupBy(s.orders.businessDate),
    db.select({ d: s.orders.businessDate, a: sql`sum(${s.refunds.amount})` }).from(s.refunds).innerJoin(s.orders, eq(s.orders.id, s.refunds.orderId)).where(and(eq(s.orders.branchId, branchId), between(s.orders.businessDate, from, to), eq(s.refunds.kind, "refund"))).groupBy(s.orders.businessDate),
    db.select({ d: s.expenses.expenseDate, a: sql`sum(${s.expenses.amount})` }).from(s.expenses).where(and(eq(s.expenses.branchId, branchId), between(s.expenses.expenseDate, from, to))).groupBy(s.expenses.expenseDate),
  ]);
  return eachDay(from, to).map((d) => {
    const x = sales.find((r) => r.d === d);
    const revenue = n(x?.net) - n(refunds.find((r) => r.d === d)?.a), food = n(cost.find((r) => r.d === d)?.c), exp = n(expenses.find((r) => r.d === d)?.a);
    return { date: d, orders: n(x?.orders), revenue, foodCost: food, expenses: exp, net: revenue - food - exp };
  });
}

/** What was really set aside, and what it would have been at another percentage, over the same sales. */
export async function sadqaWhatIf(branchId: string, from: string, to: string, percent: number, itemIds: string[] | null) {
  const db = await getDb();
  const bps = Math.round(percent * 100);
  const where = and(live(branchId, from, to), eq(s.orderItems.isVoided, false));
  const picked = itemIds ? (itemIds.length ? inArray(s.orderItems.itemId, itemIds) : sql`false`) : sql`true`;
  const [r] = await db.select({
    actual: sql`coalesce(sum(${s.orderItems.sadqaAmount}), 0)`, sales: sql`coalesce(sum(${s.orderItems.lineTotal}) filter (where ${picked}), 0)`,
    would: sql`coalesce(sum(round(${s.orderItems.lineTotal} * ${bps}::numeric / 10000)) filter (where ${picked}), 0)`,
    actualPicked: sql`coalesce(sum(${s.orderItems.sadqaAmount}) filter (where ${picked}), 0)`,
  }).from(s.orderItems).innerJoin(s.orders, eq(s.orders.id, s.orderItems.orderId)).where(where);
  // items outside the choice keep what they really had
  return { sales: n(r.sales), actual: n(r.actual), wouldBe: n(r.actual) - n(r.actualPicked) + n(r.would) };
}

/** Where one ingredient's stock came from and went to: opening + everything recorded = closing. */
export async function stockStory(branchId: string, ingredientId: string, from: string, to: string) {
  const db = await getDb();
  const where = and(eq(s.stockMovements.branchId, branchId), eq(s.stockMovements.ingredientId, ingredientId));
  const [[now], [since], byType, rows] = await Promise.all([
    db.select({ q: s.ingredientStock.quantity }).from(s.ingredientStock).where(and(eq(s.ingredientStock.branchId, branchId), eq(s.ingredientStock.ingredientId, ingredientId))),
    db.select({ start: sql`coalesce(sum(${s.stockMovements.quantity}) filter (where ${gte(s.stockMovements.createdAt, startOf(from))}), 0)`, end: sql`coalesce(sum(${s.stockMovements.quantity}) filter (where ${gt(s.stockMovements.createdAt, endOf(to))}), 0)` }).from(s.stockMovements).where(where),
    db.select({ type: s.stockMovements.type, q: sql`sum(${s.stockMovements.quantity})`, times: sql`count(*)` }).from(s.stockMovements).where(and(where, gte(s.stockMovements.createdAt, startOf(from)), lte(s.stockMovements.createdAt, endOf(to)))).groupBy(s.stockMovements.type),
    db.select({ at: s.stockMovements.createdAt, type: s.stockMovements.type, q: s.stockMovements.quantity, note: s.stockMovements.note }).from(s.stockMovements).where(and(where, notInArray(s.stockMovements.type, ["sale"]), gte(s.stockMovements.createdAt, startOf(from)), lte(s.stockMovements.createdAt, endOf(to)))).orderBy(desc(s.stockMovements.createdAt)).limit(30),
  ]);
  const current = n(now?.q);
  return { current, opening: current - n(since.start), closing: current - n(since.end), byType: byType.map((t) => ({ type: t.type, qty: n(t.q), times: n(t.times) })), rows: rows.map((r) => ({ date: businessDate(r.at), type: r.type, qty: n(r.q), note: r.note ?? "" })) };
}

/** Per day: was there anything recorded? Used to ask about bills and expenses that were never entered. */
export async function dayChecklist(branchId: string, from: string, to: string) {
  const db = await getDb();
  const poDay = karachiDay(s.purchaseOrders.createdAt), mvDay = karachiDay(s.stockMovements.createdAt);
  const [orders, bills, expenses, stock] = await Promise.all([
    db.select({ d: s.orders.businessDate, c: sql`count(*)` }).from(s.orders).where(live(branchId, from, to)).groupBy(s.orders.businessDate),
    db.select({ d: poDay, c: sql`count(*)` }).from(s.purchaseOrders).where(and(eq(s.purchaseOrders.branchId, branchId), notInArray(s.purchaseOrders.status, ["cancelled"]), gte(s.purchaseOrders.createdAt, startOf(from)), lte(s.purchaseOrders.createdAt, endOf(to)))).groupBy(sql`1`),
    db.select({ d: s.expenses.expenseDate, c: sql`count(*)` }).from(s.expenses).where(and(eq(s.expenses.branchId, branchId), between(s.expenses.expenseDate, from, to))).groupBy(s.expenses.expenseDate),
    db.select({ d: mvDay, type: s.stockMovements.type, c: sql`count(*)` }).from(s.stockMovements).where(and(eq(s.stockMovements.branchId, branchId), inArray(s.stockMovements.type, ["count", "wastage"]), gte(s.stockMovements.createdAt, startOf(from)), lte(s.stockMovements.createdAt, endOf(to)))).groupBy(sql`1`, s.stockMovements.type),
  ]);
  const at = (rows: { d: string; c: unknown }[], d: string) => n(rows.find((r) => r.d === d)?.c);
  return eachDay(from, to).map((d) => ({ date: d, orders: at(orders, d), bills: at(bills, d), expenses: at(expenses, d), stockCounts: at(stock.filter((x) => x.type === "count"), d), wastage: at(stock.filter((x) => x.type === "wastage"), d) }));
}

/** Same supplier, same day, same total: almost always the same bill typed in twice. */
export async function samePurchase(branchId: string, supplierId: string, day: string, total: number) {
  const db = await getDb();
  const [r] = await db.select({ no: s.purchaseOrders.poNo }).from(s.purchaseOrders).where(and(eq(s.purchaseOrders.branchId, branchId), eq(s.purchaseOrders.supplierId, supplierId), eq(s.purchaseOrders.total, total), notInArray(s.purchaseOrders.status, ["cancelled"]), gte(s.purchaseOrders.createdAt, startOf(day)), lte(s.purchaseOrders.createdAt, endOf(day)))).limit(1);
  return r?.no ?? null;
}

export type Doubt = { check: string; detail: string };
/** Records that do not fit together. Facts only: the assistant asks the person where each one came from. */
export async function doubts(branchId: string, from: string, to: string, money: boolean): Promise<Doubt[]> {
  const db = await getDb();
  const inRange = and(eq(s.stockMovements.branchId, branchId), gte(s.stockMovements.createdAt, startOf(from)), lte(s.stockMovements.createdAt, endOf(to)));
  const poDay = karachiDay(s.purchaseOrders.createdAt), mvDay = karachiDay(s.stockMovements.createdAt);
  const [negative, twice, prices, counts, noRecipe, adjustments, days] = await Promise.all([
    db.select({ name: s.ingredients.name, q: s.ingredientStock.quantity, unit: s.units.code }).from(s.ingredientStock).innerJoin(s.ingredients, eq(s.ingredients.id, s.ingredientStock.ingredientId)).innerJoin(s.units, eq(s.units.id, s.ingredients.baseUnitId)).where(and(eq(s.ingredientStock.branchId, branchId), lt(s.ingredientStock.quantity, "0"), eq(s.ingredients.isActive, true))).orderBy(asc(s.ingredientStock.quantity)).limit(15),
    db.select({ supplier: s.suppliers.name, d: poDay, total: s.purchaseOrders.total, c: sql`count(*)`, nos: sql<string>`string_agg(${s.purchaseOrders.poNo}, ', ')` }).from(s.purchaseOrders).innerJoin(s.suppliers, eq(s.suppliers.id, s.purchaseOrders.supplierId)).where(and(eq(s.purchaseOrders.branchId, branchId), notInArray(s.purchaseOrders.status, ["cancelled"]), gt(s.purchaseOrders.total, 0), gte(s.purchaseOrders.createdAt, startOf(from)), lte(s.purchaseOrders.createdAt, endOf(to)))).groupBy(s.suppliers.name, sql`2`, s.purchaseOrders.total).having(sql`count(*) > 1`).limit(10),
    db.select({ name: s.ingredients.name, d: mvDay, cost: s.stockMovements.unitCost, usual: sql`avg(${s.stockMovements.unitCost}) over (partition by ${s.stockMovements.ingredientId})`, times: sql`count(*) over (partition by ${s.stockMovements.ingredientId})` }).from(s.stockMovements).innerJoin(s.ingredients, eq(s.ingredients.id, s.stockMovements.ingredientId)).where(and(inRange, eq(s.stockMovements.type, "purchase"), gt(s.stockMovements.unitCost, 0))).limit(2000),
    db.select({ name: s.ingredients.name, d: mvDay, q: s.stockMovements.quantity, unit: s.units.code, value: sql`abs(${s.stockMovements.quantity} * ${s.stockMovements.unitCost})` }).from(s.stockMovements).innerJoin(s.ingredients, eq(s.ingredients.id, s.stockMovements.ingredientId)).innerJoin(s.units, eq(s.units.id, s.ingredients.baseUnitId)).where(and(inRange, eq(s.stockMovements.type, "count"), lt(s.stockMovements.quantity, "0"))).orderBy(desc(sql`abs(${s.stockMovements.quantity} * ${s.stockMovements.unitCost})`)).limit(8),
    db.select({ name: s.orderItems.nameSnapshot, q: sql`sum(${s.orderItems.quantity})` }).from(s.orderItems).innerJoin(s.orders, eq(s.orders.id, s.orderItems.orderId)).where(and(live(branchId, from, to), eq(s.orderItems.isVoided, false), sql`not exists (select 1 from ${s.recipes} where ${s.recipes.itemId} = ${s.orderItems.itemId})`)).groupBy(s.orderItems.nameSnapshot).orderBy(desc(sql`sum(${s.orderItems.quantity})`)).limit(15),
    db.select({ name: s.ingredients.name, d: mvDay, q: s.stockMovements.quantity, unit: s.units.code }).from(s.stockMovements).innerJoin(s.ingredients, eq(s.ingredients.id, s.stockMovements.ingredientId)).innerJoin(s.units, eq(s.units.id, s.ingredients.baseUnitId)).where(and(inRange, eq(s.stockMovements.type, "adjustment"), sql`coalesce(${s.stockMovements.note}, '') = ''`)).limit(10),
    dayChecklist(branchId, from, to),
  ]);
  const q = (v: unknown, unit: string) => `${Math.round(n(v) * 100) / 100} ${unit}`;
  const out: Doubt[] = [];
  for (const x of negative) out.push({ check: "Stock below zero", detail: `${x.name}: ${q(x.q, x.unit)}. More was used than was ever entered: an opening stock or a bill is missing, or the recipe is wrong.` });
  for (const x of twice) out.push({ check: "Possible double bill", detail: `${x.supplier}, ${x.d}: ${n(x.c)} bills with exactly the same total (${x.nos}).` });
  for (const x of prices.filter((p) => n(p.times) >= 3 && (n(p.cost) > n(p.usual) * 1.6 || n(p.cost) < n(p.usual) * 0.5)).slice(0, 10)) out.push({ check: "Unusual price", detail: `${x.name} on ${x.d} was ${n(x.cost) > n(x.usual) ? "much dearer" : "much cheaper"} than usual${money ? ` (Rs ${(n(x.cost) / 100).toFixed(2)} against about Rs ${(n(x.usual) / 100).toFixed(2)} per unit)` : ""}.` });
  for (const x of counts) out.push({ check: "Count found less than the record", detail: `${x.name} on ${x.d}: ${q(x.q, x.unit)}.` });
  for (const x of noRecipe) out.push({ check: "Sold without a recipe", detail: `${x.name}: ${n(x.q)} sold, but no stock was deducted and its profit shows no food cost.` });
  for (const x of adjustments) out.push({ check: "Adjustment with no reason", detail: `${x.name} on ${x.d}: ${q(x.q, x.unit)}.` });
  const open = days.filter((d) => d.orders > 0), today = businessDate();
  const firstBill = days.find((d) => d.bills)?.date;
  const noBill = open.filter((d) => !d.bills && d.date !== today && firstBill && d.date > firstBill), noExp = open.filter((d) => !d.expenses && d.date !== today);
  if (open.length && !firstBill) out.push({ check: "No bills at all", detail: `${open.length} days had sales in this period but no purchase bill is recorded.` });
  if (noBill.length) out.push({ check: "Days with sales but no purchase bill", detail: `${noBill.length} days: ${noBill.slice(0, 20).map((d) => d.date).join(", ")}${noBill.length > 20 ? " …" : ""}` });
  if (noExp.length) out.push({ check: "Days with sales but no expense entered", detail: `${noExp.length} days: ${noExp.slice(0, 20).map((d) => d.date).join(", ")}${noExp.length > 20 ? " …" : ""}` });
  const shut = open.length ? days.filter((d) => !d.orders && d.date > open[0].date && d.date < open.at(-1)!.date) : [];
  if (shut.length) out.push({ check: "Days with no sales at all", detail: shut.slice(0, 20).map((d) => d.date).join(", ") });
  return out;
}
