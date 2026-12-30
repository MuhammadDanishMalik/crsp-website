import "server-only";
import { sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { businessDate } from "@/lib/domain/dates";
import { convertQty } from "@/lib/domain/inventory";
import { addDays } from "@/lib/queries/dashboard";
import { loadStock, loadUnits } from "@/lib/queries/inventory";
import { eachDay, matchName } from "./match";

/** Goods that arrive: which stock item is meant, how fast it really sells here, and how long the new quantity will last. */
const LEARN = 28;
const DRINK = /cold ?drink|soft ?drink|drink|bott?le|bot[ao]l|pepsi|coke|coca|cola|sprite|fanta|7 ?up|seven ?up|dew|mirinda|کولڈ|ڈرنک|بوتل|ड्रिंक|बोतल/i;
/** "1.5 litre", "350ml", "500 g" → one number to compare sizes with */
export function sizeOf(text: string): number | null {
  const m = /(\d+(?:\.\d+)?)\s*(ml|millilit(?:er|re)s?|l|lt|ltr|lit(?:er|re)s?|kg|kilo|g|gm|gram)\b/i.exec(text);
  if (!m) return null;
  const big = /^(l|lt|ltr|lit|k)/i.test(m[2]);
  return Math.round(Number(m[1]) * (big ? 1000 : 1));
}
const r1 = (x: number) => (Math.abs(x) >= 20 ? Math.round(x) : Math.round(x * 10) / 10);

/** What went out per day in the last 28 full days: from the stock record, or from sales × recipe where sales were not taken off the stock. */
export async function usage(branchId: string, ids: string[]) {
  const db = await getDb(), to = addDays(businessDate(), -1), from = addDays(to, -(LEARN - 1));
  const out = new Map<string, { days: number[]; from: "stock record" | "sales and recipes" }>();
  if (!ids.length) return out;
  const list = sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `);
  const [moved, sold, first, { conv }, base] = await Promise.all([
    db.execute(sql`select m.ingredient_id::text as i, coalesce(o.business_date, (m.created_at at time zone 'Asia/Karachi')::date)::text as d, -sum(m.quantity) as q from stock_movements m left join orders o on o.id = m.order_id where m.branch_id = ${branchId} and m.type = 'sale' and m.ingredient_id in (${list}) and coalesce(o.business_date, (m.created_at at time zone 'Asia/Karachi')::date) between ${from} and ${to} group by 1, 2`),
    db.execute(sql`select r.ingredient_id::text as i, r.unit_id::text as u, o.business_date::text as d, sum(l.quantity * r.quantity) as q from order_items l join orders o on o.id = l.order_id join recipes r on r.item_id = l.item_id left join item_sizes z on z.id = r.size_id where o.branch_id = ${branchId} and o.business_date between ${from} and ${to} and o.status not in ('voided', 'held') and not l.is_voided and (r.size_id is null or z.name = l.size_name) and r.ingredient_id in (${list}) group by 1, 2, 3`),
    db.execute(sql`select min(business_date)::text as d from orders where branch_id = ${branchId} and status not in ('voided', 'held')`),
    loadUnits(), db.execute(sql`select id::text as i, base_unit_id::text as u from ingredients where id in (${list})`),
  ]);
  const start = String((first.rows[0] as { d?: string } | undefined)?.d ?? to), span = eachDay(start > from ? start : from, to);
  const add = (m: Map<string, number>, d: string, q: number) => m.set(d, (m.get(d) ?? 0) + q);
  for (const id of ids) {
    const a = new Map<string, number>(), b = new Map<string, number>(), unit = (base.rows as { i: string; u: string }[]).find((x) => x.i === id)?.u ?? "";
    for (const x of moved.rows as { i: string; d: string; q: string }[]) if (x.i === id) add(a, x.d, Number(x.q));
    for (const x of sold.rows as { i: string; u: string; d: string; q: string }[]) if (x.i === id) { try { add(b, x.d, convertQty(Number(x.q), x.u, unit, conv)); } catch { /* a recipe in a unit that does not fit: left out */ } }
    const record = a.size >= b.size / 2 && a.size > 0;
    out.set(id, { days: span.map((d) => Math.max(0, (record ? a : b).get(d) ?? 0)), from: record ? "stock record" : "sales and recipes" });
  }
  return out;
}

/** Between the shop's busiest and quietest week, so nobody takes one number for a promise. */
export function lasts(qty: number, days: number[]) {
  const sum = (x: number[]) => x.reduce((t, v) => t + v, 0), perDay = days.length ? sum(days) / days.length : 0;
  if (!perDay || qty <= 0) return null;
  const weeks = days.length > 7 ? days.slice(6).map((_, i) => sum(days.slice(i, i + 7)) / 7) : [perDay];
  const quiet = Math.min(...weeks.filter((w) => w > 0)), about = Math.round(qty / perDay);
  return { perDay, perDayLast7: sum(days.slice(-7)) / Math.min(7, days.length), days: about, soonest: Math.round(qty / Math.max(...weeks)), latest: Math.round(qty / quiet), until: addDays(businessDate(), Math.min(about, 3650)) };
}

export async function restock(branchId: string, a: { item: string; size?: string; quantity?: number; perPack?: number }, money: boolean) {
  const all = await loadStock(branchId), size = sizeOf(a.size ?? "") ?? sizeOf(a.item);
  const m = matchName(a.item, all);
  let found = m.hit ? [m.hit] : m.close.length ? all.filter((x) => m.close.includes(x.name)) : [];
  if (!m.hit && DRINK.test(a.item)) { const drinks = all.filter((x) => (DRINK.test(x.name) || /water/i.test(x.name)) && (!/water/i.test(x.name) || /water|pani/i.test(a.item))); if (drinks.length) found = drinks; }
  if (size && found.length > 1) { const same = found.filter((x) => sizeOf(x.name) === size); if (same.length) found = same; }
  if (size && found.length > 1) { const kept = found.filter((x) => x.unit === "pc"); if (kept.length) found = kept; } // a double kept in ml is not where bottles go
  if (!found.length) return { found: 0, tell: "Nothing in stock has this name. Look at these names for the one they mean; if none fits, it is new to the shop: say so and ask.", names: all.map((x) => x.name) };
  const some = found.slice(0, 8), use = await usage(branchId, some.map((x) => x.id)), db = await getDb();
  const ids = sql.join(some.map((x) => sql`${x.id}::uuid`), sql`, `);
  const last = (await db.execute(sql`select distinct on (l.ingredient_id) l.ingredient_id::text as i, (h.created_at at time zone 'Asia/Karachi')::date::text as d, l.quantity as q, l.unit_cost as c, s.name from purchase_order_lines l join purchase_orders h on h.id = l.po_id join suppliers s on s.id = h.supplier_id where h.branch_id = ${branchId} and h.status <> 'cancelled' and l.ingredient_id in (${ids}) order by l.ingredient_id, h.created_at desc`)).rows as { i: string; d: string; q: string; c: string; name: string }[];
  const pieces = a.quantity === undefined ? undefined : a.quantity * (a.perPack ?? 1);
  const items = some.map((x) => {
    const u = use.get(x.id)!, before = lasts(x.qty, u.days), arrived = pieces === undefined ? undefined : lasts(pieces, u.days), together = pieces === undefined ? undefined : lasts(Math.max(0, x.qty) + pieces, u.days), rate = lasts(1, u.days), buy = last.find((l) => l.i === x.id);
    const say = (l: ReturnType<typeof lasts> | undefined) => l && { days: l.days, inABusyWeek: l.soonest, inAQuietWeek: l.latest, untilAbout: l.until };
    return {
      name: x.name, unit: x.unit, inStockByRecord: r1(x.qty), goesOutPerDay: rate ? r1(rate.perDay) : 0, perDayLast7Days: rate ? r1(rate.perDayLast7) : 0, workedOutFrom: u.from, daysLookedAt: u.days.length,
      presentStockLasts: say(before), theNewGoodsAlone: say(arrived), newAndPresentTogether: say(together),
      lastBill: buy ? { date: buy.d, quantity: r1(Number(buy.q)), supplier: buy.name, each: money ? `Rs ${(Number(buy.c) / 100).toFixed(2)}` : undefined } : "never entered",
      careful: [
        !rate && x.unit !== "pc" && DRINK.test(x.name) && `Kept in ${x.unit}, not in bottles, and no sale uses it: probably a double of another drink. Do not enter bottles here.`,
        !rate && "None went out in these days, so nobody can say how long it lasts.",
        rate && u.days.length < 14 && `Only ${u.days.length} days of sales: a rough guess.`,
        x.qty < 0 && "The record is below zero: goods arrived earlier without being entered, or the count is wrong. Ask how many are on the shelf.",
        u.from === "sales and recipes" && rate && x.qty > 0 && "Sales were not taken off this stock, so the quantity by record is probably too high. Ask how many are on the shelf.",
        (together?.days ?? 0) > 60 && "More than two months of stock: ask if the quantity is right, and check the expiry date.",
      ].filter(Boolean),
    };
  });
  return {
    found: found.length, arrivedInAll: pieces, items,
    stillToAsk: [found.length > 1 && "Which one: size, and bottle or can (stock is kept by size, not by flavour)", a.quantity === undefined && "How many arrived", a.quantity !== undefined && a.perPack === undefined && some[0].unit === "pc" && "Single pieces or cartons; if cartons, how many pieces in one"].filter(Boolean),
  };
}
