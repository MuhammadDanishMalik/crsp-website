import "server-only";
import type { Session } from "@/lib/auth/session";
import { businessDate } from "@/lib/domain/dates";
import { loadPnl } from "@/lib/queries/accounts";
import { addDays, loadDashboard } from "@/lib/queries/dashboard";
import { dailyProfit } from "./facts";
import { changeOf, rupees } from "./visuals";

/** A card on the empty screen: something true about the shop right now, and the question it leads to. No AI call is needed for it. */
export type Starter = { title: string; value: string; note: string; question: string; bars: number[] };

export async function starters(session: Session): Promise<Starter[]> {
  if (!session.can("dashboard.view") || !session.can("money.view")) return [];
  const to = addDays(businessDate(), -1), from = addDays(to, -6), b = session.branchId;
  const profit = session.can("report.financial");
  const [d, p, days] = await Promise.all([loadDashboard([b], from, to), profit ? loadPnl(b, from, to) : null, profit ? dailyProfit(b, from, to) : []]);
  if (!d.orders) return [];
  const change = changeOf(d.sales, d.prevSales), rush = d.hours.reduce((x, h) => (h.orders > x.orders ? h : x), d.hours[0]), best = d.top[0];
  return [
    { title: "Sales, last 7 days", value: rupees(d.sales), note: change === undefined ? `${d.orders} orders` : `${change > 0 ? "+" : ""}${change}% against the 7 days before`, question: "Pichle 7 din ki sale us se pehle ke 7 din se compare karo", bars: d.daily.map((x) => x.sales) },
    ...(p ? [{ title: "Net profit, last 7 days", value: rupees(p.net), note: `Food cost ${rupees(p.foodCost)}`, question: "Pichle 7 din ka munafa dikhao, sab se acha din kaunsa tha?", bars: days.map((x) => Math.max(0, x.net)) }] : []),
    ...(best ? [{ title: "Best seller", value: best.name, note: `${best.qty} sold in 7 days`, question: `${best.name} ke saath log sab se zyada kya lete hain?`, bars: d.top.map((x) => x.qty) }] : []),
    { title: "Busiest hour", value: rush.label.replace("a", " am").replace("p", " pm"), note: `${rush.orders} orders in 7 days`, question: "Sab se zyada rush kis din aur kis waqt hota hai?", bars: d.hours.map((x) => x.orders) },
  ];
}
