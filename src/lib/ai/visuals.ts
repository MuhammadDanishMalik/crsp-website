import { formatPKR } from "@/lib/domain/money";

/** Cards and charts beside an answer. Built from the shop's records by the software itself: the AI never writes a figure in them. */
export type Tile = { label: string; value: string; change?: number; good?: "up" | "down"; note?: string };
/** One bar has `a` (this period), and `b` when it is compared with another. Money is paisa. */
export type Chart = { title: string; kind: "columns" | "bars"; money: boolean; names: [string] | [string, string]; points: { label: string; a: number; b?: number }[] };
/** Many periods against each other, one figure at a time. The charts beside it are the same figures, for the PDF. */
export type Board = { unit: "month" | "week"; metrics: { key: string; label: string; money: boolean; good: "up" | "down"; average?: boolean }[]; periods: { label: string; days: number; full: boolean; values: Record<string, number> }[] };
/** A plan to act on. Money is paisa and worked out by the software. */
export type Plan = { goal: string; when?: string; offers: { name: string; price: number; apart: number; saves: number; off: number; cost?: number; left?: number; foodPct?: number; items: { name: string; qty: number; price: number }[] }[]; steps: { when: string; who?: string; what: string }[]; checks: string[] };
export type Visual = { plan?: Plan; board?: Board; title: string; period: string; against?: string; note?: string; href: string; tiles: Tile[]; charts: Chart[] };

export const rupees = (paisa: number) => formatPKR(Math.round(paisa / 100) * 100);
export const show = (c: Pick<Chart, "money">, v: number) => (c.money ? rupees(v) : v.toLocaleString("en-PK"));
/** Whole percent against the other period; nothing when there is nothing to compare with. */
export const changeOf = (now: number, before: number) => (before > 0 ? Math.round(((now - before) / before) * 100) : undefined);
const nice = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
export const span = (from: string, to: string) => (from === to ? nice(from) : `${nice(from)} – ${nice(to)}`);
export const changeless = (label: string, value: string): Tile => ({ label, value });
const tile = (label: string, now: number, before: number | undefined, money: boolean, good?: "up" | "down"): Tile => ({ label, value: show({ money }, now), change: before === undefined ? undefined : changeOf(now, before), good, note: before === undefined ? undefined : `was ${show({ money }, before)}` });

/** "2026-10" and "2026-10-21" as people write them. */
export const niceDate = (t: string) => t.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (d) => nice(d)).replace(/^(\d{4})-(\d{2})$/, (_, y, m) => new Date(`${y}-${m}-15T12:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" }));

export function boardVisual(from: string, to: string, b: Board): Visual {
  return {
    title: b.unit === "month" ? "Month by month" : "Week by week", period: span(from, to), href: `/admin/reports?from=${from}&to=${to}`, board: b, tiles: [],
    note: "Full days only, today is not counted",
    charts: b.metrics.map((m) => ({ title: `${m.label} by ${b.unit}`, kind: "bars" as const, money: m.money, names: [m.label] as [string], points: b.periods.map((p) => ({ label: p.full ? p.label : `${p.label} (${p.days} days)`, a: p.values[m.key] })) })),
  };
}

type Dash = { from: string; to: string; days: number; sales: number; orders: number; aov: number; prevSales: number; prevOrders: number; daily: { label: string; sales: number }[]; hours: { label: string; sales: number }[]; top: { name: string; qty: number; revenue: number }[] };
const soFar = (to: string, today: string) => (to >= today ? "Today is not over yet, so its figures are lower than a full day." : undefined);

export function salesVisual(d: Dash, today: string): Visual {
  const one = d.from === d.to, had = d.prevOrders > 0, early = one && d.to >= today; // a morning against a whole day would always look like a crash
  const show3 = (t: Tile): Tile => (early && t.change !== undefined ? { ...t, change: undefined, note: t.note?.replace("was", "yesterday") } : t);
  return {
    title: "Sales", period: span(d.from, d.to), against: had ? (one ? "the day before" : `the ${d.days} days before`) : undefined, note: soFar(d.to, today), href: `/admin?from=${d.from}&to=${d.to}`,
    tiles: [tile("Total sales", d.sales, had ? d.prevSales : undefined, true, "up"), tile("Orders", d.orders, had ? d.prevOrders : undefined, false, "up"), tile("Average bill", d.aov, had ? Math.round(d.prevSales / d.prevOrders) : undefined, true, "up")].map(show3),
    charts: [
      { title: one ? "Sales by hour" : "Sales by day", kind: "columns" as const, money: true, names: ["Sales"] as [string], points: (one ? d.hours : d.daily).map((x) => ({ label: x.label, a: x.sales })) },
      { title: "Top items by quantity", kind: "bars" as const, money: false, names: ["Sold"] as [string], points: d.top.slice(0, 5).map((t) => ({ label: t.name, a: t.qty })) },
    ].filter((c) => c.points.some((p) => p.a)),
  };
}

type Pnl = { orders: number; revenue: number; foodCost: number; expenseTotal: number; net: number };
export function profitVisual(from: string, to: string, p: Pnl, before: Pnl | null, daily: { date: string; net: number }[] | null, today: string): Visual {
  const b = before?.orders ? before : undefined;
  return {
    title: "Profit and loss", period: span(from, to), against: b ? (from === to ? "the day before" : "the same number of days before") : undefined, note: soFar(to, today), href: `/admin/accounts?from=${from}&to=${to}`,
    tiles: [tile("Sales without tax", p.revenue, b?.revenue, true, "up"), tile("Food cost", p.foodCost, b?.foodCost, true), tile("Expenses", p.expenseTotal, b?.expenseTotal, true, "down"), tile("Net profit", p.net, b?.net, true, "up")],
    charts: daily && daily.length > 1 ? [{ title: "Net profit by day", kind: "columns", money: true, names: ["Net profit"], points: daily.map((d) => ({ label: d.date.slice(5).split("-").reverse().join("/"), a: d.net })) }] : [],
  };
}

export function compareVisual(a: Dash, b: Dash, pa: Pnl | null, pb: Pnl | null, today: string): Visual {
  const A = span(a.from, a.to), B = span(b.from, b.to);
  const rows = Math.max(a.daily.length, b.daily.length), days = a.days > 1 && b.days > 1 && rows > 1;
  const hours = a.days === 1 && b.days === 1 ? [...new Set([...a.hours, ...b.hours].map((h) => h.label))] : [];
  return {
    title: "Comparison", period: A, against: B, href: `/admin?from=${a.from}&to=${a.to}`,
    note: [a.days !== b.days ? `${a.days} day${a.days > 1 ? "s" : ""} against ${b.days} day${b.days > 1 ? "s" : ""}.` : "", soFar(a.to > b.to ? a.to : b.to, today) ?? ""].filter(Boolean).join(" ") || undefined,
    tiles: [tile("Total sales", a.sales, b.sales, true, "up"), tile("Orders", a.orders, b.orders, false, "up"), tile("Average bill", a.aov, b.aov, true, "up"), ...(pa && pb ? [tile("Net profit", pa.net, pb.net, true, "up")] : [])],
    charts: [
      ...(days ? [{ title: "Sales by day", kind: "columns" as const, money: true, names: [A, B] as [string, string], points: Array.from({ length: rows }, (_, i) => ({ label: `Day ${i + 1}`, a: a.daily[i]?.sales ?? 0, b: b.daily[i]?.sales ?? 0 })) }] : []),
      ...(hours.length ? [{ title: "Sales by hour", kind: "columns" as const, money: true, names: [A, B] as [string, string], points: hours.map((label) => ({ label, a: a.hours.find((h) => h.label === label)?.sales ?? 0, b: b.hours.find((h) => h.label === label)?.sales ?? 0 })) }] : []),
      { title: "Top items by quantity", kind: "bars" as const, money: false, names: [A, B] as [string, string], points: a.top.filter((t) => b.top.some((x) => x.name === t.name)).slice(0, 5).map((t) => ({ label: t.name, a: t.qty, b: b.top.find((x) => x.name === t.name)!.qty })) },
    ].filter((c) => c.points.length),
  };
}

export function sadqaVisual(from: string, to: string, percent: number, w: { sales: number; actual: number; wouldBe: number }): Visual {
  return {
    title: `Sadqa at ${percent}%`, period: span(from, to), href: `/admin/sadqa?from=${from}&to=${to}`,
    tiles: [{ label: `Would have been at ${percent}%`, value: rupees(w.wouldBe) }, { label: "Really set aside", value: rupees(w.actual) }, { label: "Difference", value: rupees(w.wouldBe - w.actual) }],
    charts: [{ title: "Sadqa over these days", kind: "bars", money: true, names: ["Amount"], points: [{ label: `At ${percent}%`, a: w.wouldBe }, { label: "Really set aside", a: w.actual }] }],
  };
}

export function customersVisual(c: { total: number; ordered: number; repeat: number; money: boolean; list: { name: string; phone: string; orders: number; spent: number }[] }, found: boolean): Visual {
  const top = c.list.filter((x) => x.orders).slice(0, 5), name = (x: { name: string; phone: string }) => `${x.name} ${x.phone}`.trim();
  return {
    title: "Customers", period: "since day one", href: "/admin/customers",
    tiles: [tile("Customers", c.total, undefined, false), tile("Have ordered", c.ordered, undefined, false), tile("Came back (2+ orders)", c.repeat, undefined, false)],
    charts: top.length ? [{ title: found ? "Orders of the customers found" : "Orders per customer", kind: "bars", money: false, names: ["Orders"], points: top.map((x) => ({ label: name(x), a: x.orders })) }, ...(c.money ? [{ title: "What they spent", kind: "bars" as const, money: true, names: ["Spent"] as [string], points: top.map((x) => ({ label: name(x), a: x.spent })) }] : [])] : [],
  };
}

/** A plan as plain lines, for the PDF and for the AI's memory of what it showed. */
export const planLines = (p: Plan): string[] => [
  p.goal,
  ...p.offers.flatMap((o) => [`${o.name}: ${rupees(o.price)} instead of ${rupees(o.apart)}`, ...o.items.map((i) => `• ${i.qty} × ${i.name}`), ...(o.cost === undefined ? [] : [`Food cost ${rupees(o.cost)} (${o.foodPct}%), left after food ${rupees(o.left!)}`])]),
  ...p.steps.map((s, i) => `${i + 1}. ${[s.when, s.who].filter(Boolean).join(", ")}: ${s.what}`),
  ...p.checks.map((c) => `✓ ${c}`),
];
