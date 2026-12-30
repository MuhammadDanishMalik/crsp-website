import "server-only";
import { sql, type SQL } from "drizzle-orm";
import type { Session } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { businessDate } from "@/lib/domain/dates";
import { addDays } from "@/lib/queries/dashboard";
import { rupees } from "./visuals";

/**
 * Keeps an eye on the shop without any AI call: it learns what is normal from the shop's own 28 days before, and reports what does not fit.
 * Facts only. Why it happened is for the assistant to ask and for the person to say.
 */
export type Finding = { area: "Sales" | "Punching" | "Money" | "Kitchen" | "Stock" | "Staff"; weight: number; title: string; detail: string; question: string };
type Row = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const nice = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const hourName = (h: number) => `${h % 12 || 12} ${h % 24 < 12 ? "am" : "pm"}`;
const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 10 : 0);
const LEARN = 28;

export async function watch(session: Session, span?: { from: string; to: string }) {
  const db = await getDb(), today = businessDate(), b = session.branchId;
  const to = span?.to ?? addDays(today, -1), from = span?.from ?? addDays(to, -6), n1 = addDays(from, -LEARN), n2 = addDays(from, -1);
  const rows = async (q: SQL) => (await db.execute(q)).rows as Row[];
  const cash = session.can("report.financial"), people = session.can("attendance.manage");
  const mine = sql`o.branch_id = ${b} and o.business_date between ${n1} and ${to}`, sold = sql`o.status not in ('voided', 'held')`, recent = sql`o.business_date >= ${from}`;
  const local = sql`(o.created_at at time zone 'Asia/Karachi')`;
  const [daily, hours, twice, voids, items, discounts, open, kitchen, shifts, stillOpen, noClock, gone, waiting, empty] = await Promise.all([
    rows(sql`select o.business_date::text as d, extract(dow from o.business_date)::int as w, count(*) as c, sum(o.total) as t from orders o where ${mine} and ${sold} group by 1, 2 order by 1`),
    // hours after midnight belong to the evening before: 24, 25 …
    rows(sql`select o.business_date::text as d, (extract(hour from ${local})::int + case when extract(hour from ${local}) < 6 then 24 else 0 end) as h, count(*) as c from orders o where ${mine} and o.status <> 'held' group by 1, 2`),
    rows(sql`with x as (select o.id, o.order_no, o.terminal_id, o.business_date::text as d, o.total, o.created_at, p.full_name as who, (select string_agg(l.item_id::text || ':' || coalesce(l.size_name, '') || ':' || l.quantity, ',' order by l.item_id, l.size_name, l.quantity) from order_items l where l.order_id = o.id and not l.is_voided) as what
        from orders o join staff p on p.id = o.created_by where o.branch_id = ${b} and o.business_date between ${from} and ${today} and ${sold} and o.total > 0),
      y as (select *, lag(order_no) over w as before_no, lag(created_at) over w as before_at from x where what is not null window w as (partition by terminal_id, d, what, total order by created_at))
      select d, order_no, before_no, total, who, round(extract(epoch from created_at - before_at))::int as secs from y where created_at - before_at < interval '3 minutes' order by created_at desc limit 20`),
    rows(sql`select coalesce(p.full_name, 'unknown') as who, ${recent} as now, count(*) as c, sum(o.total) as t, count(*) filter (where coalesce(o.void_reason, '') = '') as bare from orders o left join staff p on p.id = o.voided_by where ${mine} and o.status = 'voided' group by 1, 2`),
    rows(sql`select coalesce(p.full_name, 'unknown') as who, ${recent} as now, count(*) as c, sum(l.line_total) as t from order_items l join orders o on o.id = l.order_id left join staff p on p.id = l.voided_by where ${mine} and ${sold} and l.is_voided group by 1, 2`),
    rows(sql`select p.full_name as who, ${recent} as now, count(*) as c, sum(o.subtotal) as gross, sum(o.discount_total) as off, count(*) filter (where o.discount_total > 0) as times from orders o join staff p on p.id = o.created_by where ${mine} and ${sold} group by 1, 2`),
    rows(sql`select count(*) as c, sum(o.total - o.amount_paid) as t, min(o.business_date)::text as since from orders o where o.branch_id = ${b} and o.business_date < ${today} and o.business_date between ${n1} and ${to} and o.status in ('open', 'held', 'sent', 'preparing', 'ready', 'served')`),
    rows(sql`select ${recent} as now, count(*) as c, avg(extract(epoch from l.bumped_at - l.sent_at)) / 60 as m from order_items l join orders o on o.id = l.order_id where ${mine} and ${sold} and l.bumped_at > l.sent_at and l.bumped_at - l.sent_at < interval '90 minutes' group by 1`),
    cash ? rows(sql`select p.full_name as who, (h.opened_at at time zone 'Asia/Karachi')::date::text as d, h.over_short as x from shifts h join staff p on p.id = h.staff_id where h.branch_id = ${b} and h.closed_at is not null and abs(h.over_short) >= 20000 and (h.opened_at at time zone 'Asia/Karachi')::date between ${from} and ${today} order by abs(h.over_short) desc limit 5`) : [],
    cash ? rows(sql`select p.full_name as who, round(extract(epoch from now() - h.opened_at) / 3600)::int as h from shifts h join staff p on p.id = h.staff_id where h.branch_id = ${b} and h.status = 'open' and h.opened_at < now() - interval '16 hours' limit 5`) : [],
    people ? rows(sql`select p.full_name as who, count(*) as c from attendance a join staff p on p.id = a.staff_id where a.branch_id = ${b} and a.work_date between ${from} and ${to} and a.clock_in is not null and a.clock_out is null group by 1 order by 2 desc limit 5`) : [],
    rows(sql`select i.name, sum(l.quantity) filter (where not (${recent})) as was, coalesce(sum(l.quantity) filter (where ${recent}), 0) as now from order_items l join orders o on o.id = l.order_id join menu_items i on i.id = l.item_id where ${mine} and ${sold} and not l.is_voided and i.is_active group by 1`),
    rows(sql`select count(*) as c from website_orders w join orders o on o.id = w.order_id where w.branch_id = ${b} and w.state = 'new' and o.status <> 'voided' and o.created_at between now() - interval '2 days' and now() - interval '10 minutes'`),
    session.can("inventory.view") ? rows(sql`select i.name, k.quantity as q, u.code as unit, x.used from ingredient_stock k join ingredients i on i.id = k.ingredient_id join units u on u.id = i.base_unit_id join (select m.ingredient_id, -sum(m.quantity) as used from stock_movements m where m.branch_id = ${b} and m.type = 'sale' and m.created_at > now() - interval '7 days' group by 1) x on x.ingredient_id = k.ingredient_id where k.branch_id = ${b} and k.quantity <= 0 and x.used > 0 and i.is_active order by x.used desc limit 30`) : [],
  ]);

  const past = daily.filter((x) => String(x.d) < from), now = daily.filter((x) => String(x.d) >= from);
  const learned = past.length, enough = learned >= 7; // a shop that has just opened has no "normal" yet
  const out: Finding[] = [], add = (f: Finding) => out.push(f);
  const total = (xs: Row[], k: string, isNow?: boolean) => xs.filter((x) => isNow === undefined || x.now === isNow).reduce((t, x) => t + n(x[k]), 0);
  const weekday = DAYS.map((name, w) => { const xs = past.filter((x) => n(x.w) === w); return { name, days: xs.length, sales: xs.length ? total(xs, "t") / xs.length : 0, orders: xs.length ? total(xs, "c") / xs.length : 0 }; });

  for (const x of now) {
    const u = weekday[n(x.w)], k = u.sales ? n(x.t) / u.sales : 1;
    if (u.days >= 2 && (k <= 0.7 || k >= 1.5)) add({ area: "Sales", weight: k <= 0.7 ? 60 + (1 - k) * 40 : 30, title: `${u.name} ${nice(String(x.d))}: sales ${k < 1 ? `${Math.round((1 - k) * 100)}% below` : `${Math.round((k - 1) * 100)}% above`} normal`, detail: `${rupees(n(x.t))} from ${n(x.c)} orders. A normal ${u.name} is ${rupees(u.sales)} from ${Math.round(u.orders)}.`, question: `${nice(String(x.d))} ko sale normal se ${k < 1 ? "kam" : "zyada"} kyun thi?` });
  }
  if (enough) {
    const per = new Map<number, number>(); for (const x of hours) if (String(x.d) < from) per.set(n(x.h), (per.get(n(x.h)) ?? 0) + n(x.c) / learned);
    for (const { d } of now) {
      const day = hours.filter((x) => x.d === d), had = day.map((x) => n(x.h)), first = Math.min(...had), last = Math.max(...had);
      const quiet = [...per].filter(([h, usual]) => usual >= 3 && h > first && h < last && !had.includes(h)).map(([h]) => h).sort((x, y) => x - y);
      if (quiet.length) add({ area: "Punching", weight: 75, title: `${nice(String(d))}: no order punched at ${quiet.map(hourName).join(", ")}`, detail: `Orders came before and after. In ${quiet.length > 1 ? "these hours" : "this hour"} there are normally about ${Math.round(quiet.reduce((t, h) => t + per.get(h)!, 0))}.`, question: `${nice(String(d))} ko ${quiet.map(hourName).join(", ")} baje koi order punch kyun nahi hua?` });
    }
    const lost = gone.filter((x) => n(x.was) / LEARN >= 1 && !n(x.now)).sort((x, y) => n(y.was) - n(x.was));
    if (lost.length) add({ area: "Sales", weight: 55, title: `${lost.length === 1 ? `${lost[0].name} has` : `${lost.length} items have`} stopped selling`, detail: `On the menu, but none sold in these days: ${lost.slice(0, 6).map((x) => `${x.name} (normally ${Math.round((n(x.was) / LEARN) * 7)} a week)`).join(", ")}.`, question: `${lost[0].name} pichle dinon mein kyun nahi bika?` });
  }
  if (twice.length) add({ area: "Punching", weight: 80, title: `${twice.length} order${twice.length > 1 ? "s" : ""} may be punched twice`, detail: `Same items, same total, same till, within 3 minutes: ${twice.slice(0, 5).map((x) => `${x.before_no} and ${x.order_no} on ${nice(String(x.d))} (${rupees(n(x.total))}, ${n(x.secs)} seconds apart, ${x.who})`).join("; ")}.`, question: "Kaunse orders do dafa punch hue lagte hain?" });
  const orders = total(now, "c"), before = total(past, "c");
  for (const [xs, what, word] of [[voids, "orders", "Orders"], [items, "items in orders", "Items"]] as const) {
    const c = total(xs, "c", true), rate = pct(c, orders), usual = pct(total(xs, "c", false), before), top = xs.filter((x) => x.now).sort((x, y) => n(y.c) - n(x.c))[0];
    if (c >= 3 && (rate >= 3 || (enough && rate >= usual * 2))) add({ area: "Punching", weight: 70 + Math.min(20, rate), title: `${c} ${what} cancelled, worth ${rupees(total(xs, "t", true))}`, detail: `${rate} for every 100 orders${enough ? `, normally ${usual}` : ""}. Most by ${top.who} (${n(top.c)}).${n(total(xs, "bare", true)) ? ` ${total(xs, "bare", true)} without a reason.` : ""}`, question: `${word === "Orders" ? "Cancel hue orders" : "Orders se nikale gaye items"} dikhao: kis ne kiye aur kyun?` });
  }
  const offRate = pct(total(discounts, "off", enough ? false : undefined), total(discounts, "gross", enough ? false : undefined));
  for (const x of discounts.filter((d) => d.now)) {
    const r = pct(n(x.off), n(x.gross));
    if (n(x.off) >= 100_000 && r >= Math.max(2, offRate * 2)) add({ area: "Money", weight: 65 + Math.min(20, r), title: `${x.who} gave ${rupees(n(x.off))} in discounts`, detail: `${r}% of the sales they punched, on ${n(x.times)} orders. The whole shop's normal is ${offRate}%.`, question: `${x.who} ne kin orders par discount diya?` });
  }
  if (n(open[0]?.c)) add({ area: "Punching", weight: 68, title: `${n(open[0].c)} old order${n(open[0].c) > 1 ? "s" : ""} never closed`, detail: `From earlier days, still open or on hold, ${rupees(n(open[0].t))} not marked as paid. The oldest is from ${nice(String(open[0].since))}.`, question: "Purane khule hue orders dikhao, paise mile ya nahi?" });
  if (n(waiting[0]?.c)) add({ area: "Punching", weight: 95, title: `${n(waiting[0].c)} website order${n(waiting[0].c) > 1 ? "s" : ""} waiting for an answer`, detail: "Nobody has accepted or rejected them for more than 10 minutes.", question: "Website ke kaunse orders jawab ka intezar kar rahe hain?" });
  if (empty.length) add({ area: "Stock", weight: 72, title: empty.length === 1 ? `${empty[0].name} is still selling, but the record says none is left` : `${empty.length} things are still used, but the record says none is left`, detail: `Most likely new goods arrived and were not entered: ${empty.slice(0, 6).map((x) => `${x.name} (${Math.round(n(x.q))} ${x.unit})`).join(", ")}.`, question: `${empty[0].name} ka naya maal aaya tha? Kitna aur kab?` });
  const k1 = kitchen.find((x) => x.now), k0 = kitchen.find((x) => !x.now), m1 = Math.round(n(k1?.m)), m0 = Math.round(n(k0?.m));
  if (n(k1?.c) >= 20 && n(k0?.c) >= 20 && m1 >= m0 * 1.3 && m1 - m0 >= 2) add({ area: "Kitchen", weight: 58, title: `Kitchen slower: ${m1} minutes per item`, detail: `Normally ${m0} minutes from punching to ready.`, question: "Kitchen kis din aur kis waqt sab se slow tha?" });
  for (const x of shifts) add({ area: "Money", weight: n(x.x) < 0 ? 85 : 50, title: `Drawer ${n(x.x) < 0 ? "short" : "over"} by ${rupees(Math.abs(n(x.x)))}`, detail: `${x.who}'s shift of ${nice(String(x.d))}: counted cash does not match the sales.`, question: `${nice(String(x.d))} ko ${x.who} ki shift mein cash ka farq kyun aaya?` });
  for (const x of stillOpen) add({ area: "Money", weight: 60, title: `${x.who}'s shift has been open for ${n(x.h)} hours`, detail: "It was never closed, so its cash was never counted.", question: "Kaunsi shifts abhi tak band nahi hui?" });
  if (noClock.length) add({ area: "Staff", weight: 35, title: "Clocked in but never out", detail: `${noClock.map((x) => `${x.who} (${n(x.c)} day${n(x.c) > 1 ? "s" : ""})`).join(", ")}. Their hours are not counted.`, question: "Kis staff ka clock out nahi laga?" });

  const usualHours = [...hours.filter((x) => String(x.d) < from).reduce((m, x) => m.set(n(x.h), (m.get(n(x.h)) ?? 0) + n(x.c)), new Map<number, number>())].sort((x, y) => y[1] - x[1]).slice(0, 3).map(([h]) => hourName(h));
  return {
    from, to, learnedFrom: enough ? { from: n1, to: n2, daysWithSales: learned } : null,
    normal: enough ? { salesPerDay: rupees(total(past, "t") / learned), ordersPerDay: Math.round(before / learned), averageBill: rupees(total(past, "t") / before), byWeekday: weekday.filter((w) => w.days).map((w) => ({ day: w.name, sales: rupees(w.sales), orders: Math.round(w.orders) })), busiestHours: usualHours, cancelledPer100Orders: pct(total(voids, "c", false), before), discountPercent: pct(total(discounts, "off", false), total(discounts, "gross", false)), kitchenMinutes: n(k0?.c) >= 20 ? m0 : undefined } : null,
    these: { salesPerDay: now.length ? rupees(total(now, "t") / now.length) : undefined, ordersPerDay: now.length ? Math.round(orders / now.length) : 0, averageBill: orders ? rupees(total(now, "t") / orders) : undefined, cancelledPer100Orders: pct(total(voids, "c", true), orders), discountPercent: pct(total(discounts, "off", true), total(discounts, "gross", true)), kitchenMinutes: n(k1?.c) >= 20 ? m1 : undefined },
    findings: out.sort((x, y) => y.weight - x.weight).slice(0, 15),
  };
}

/** For the start screen: the few that matter most. A failure here must never keep the page from opening. */
export async function worthALook(session: Session): Promise<Finding[]> {
  if (!session.can("dashboard.view") || !session.can("money.view") || !session.can("report.sales")) return [];
  try { return (await watch(session)).findings.slice(0, 3); } catch (e) { console.error("[ai] watch", e); return []; }
}
