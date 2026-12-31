import "server-only";
import { and, asc, eq, isNotNull } from "drizzle-orm";
import { z } from "zod";
import type { Session } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import { businessDate } from "@/lib/domain/dates";
import { convertQty } from "@/lib/domain/inventory";
import { formatPKR } from "@/lib/domain/money";
import type { Permission } from "@/lib/domain/permissions";
import { loadPnl } from "@/lib/queries/accounts";
import { addDays, firstOrderDate, loadDashboard } from "@/lib/queries/dashboard";
import { loadRecipes, loadStock, loadUnits } from "@/lib/queries/inventory";
import { loadSadqa, loadSadqaRules, sadqaBalance } from "@/lib/queries/sadqa";
import { REPORTS, type Col } from "@/lib/reports/engine";
import { runtimeEnv } from "@/lib/env";
import { dailyProfit, dayChecklist, doubts, sadqaWhatIf, samePurchase, stockStory } from "./facts";
import { eachDay, isDay, matchName, matchUnit, type Named } from "./match";
import { memories, propose, shopNotes, type Card, type Change, NEEDS } from "./proposals";
import type { ToolSpec } from "./provider";
import { analyse, analyseArgs } from "./analyse";
import { query } from "./query";
import * as office from "./office";
import { lasts, restock, usage } from "./restock";
import { missingData } from "./missing";
import { planOf } from "./plan";
import { suspects } from "./dummy";
import { loadPublicMenu, popularItemIds, websiteOrderStatus } from "@/lib/queries/menu";
import { keepPhoto, siteLook } from "@/lib/queries/site-look";
import { cardPhoto, imageOf, inBanner, offers, ownPhoto } from "@/lib/domain/menu-images";
import { watch } from "./watch";
import { hasWeather, weather } from "./weather";
import { rupees, boardVisual, niceDate, span, type Board, compareVisual, customersVisual, profitVisual, sadqaVisual, salesVisual, type Visual } from "./visuals";

/** A problem the AI can put right itself (wrong name, missing date): goes back to it as the tool's answer. */
class Ask extends Error {}
/** Data for the AI, with the cards and charts the person sees. */
class Shown { constructor(readonly data: object, readonly visual: Visual) {} }
/** A text or CSV that came with this message. */
export type Attached = { name: string; text: string } | null;
type Run = (args: Record<string, unknown>, session: Session, photos: string[], file: Attached) => Promise<unknown>;
type Tool = { name: string; description: string; needs: Permission[]; schema: z.ZodType; run: Run };

const day = z.string().refine(isDay, "Use a real date, YYYY-MM-DD");
const range = { from: day.optional().describe("First day YYYY-MM-DD. Leave out for the shop's first day of sales"), to: day.optional().describe("Last day YYYY-MM-DD. Leave out for today") };
const money = (paisa: number) => formatPKR(paisa);
const round = (x: number) => Math.round(x * 1000) / 1000;

async function days(session: Session, a: { from?: string; to?: string }, most = 800) {
  const to = a.to ?? businessDate(), from = a.from ?? (await firstOrderDate([session.branchId])) ?? to;
  if (from > to) throw new Ask("The first day is after the last day");
  if (eachDay(from, to).length > most) throw new Ask(`Choose at most ${most} days`);
  return { from, to };
}
const pick = <T extends Named>(what: string, name: string, list: T[]): T => {
  const m = matchName(name, list);
  if (m.hit !== null) return m.hit;
  const close = m.close ?? [];
  throw new Ask(close.length ? `"${name}" is not clear. Did they mean: ${close.join(", ")}? Ask the person.` : `No ${what} called "${name}" exists. Use the list tool for exact names, or ask the person.`);
};
async function ingredientBook() {
  const db = await getDb();
  const [ings, { units, conv }] = await Promise.all([db.select().from(s.ingredients).where(eq(s.ingredients.isActive, true)), loadUnits()]);
  return {
    ings, code: (id: string) => units.find((u) => u.id === id)?.code ?? "",
    line(name: string, qty: number, unit: string) {
      const ing = pick("ingredient", name, ings), u = matchUnit(unit, units);
      if (!u) throw new Ask(`Unit "${unit}" is not known. Units: ${units.map((x) => x.code).join(", ")}`);
      try { return { ing, unit: u, base: convertQty(qty, u.id, ing.baseUnitId, conv) }; } catch { throw new Ask(`${ing.name} is kept in ${units.find((x) => x.id === ing.baseUnitId)?.code}; "${unit}" cannot be converted. Ask for the quantity in that unit.`); }
    },
  };
}
async function menu() {
  return (await getDb()).select({ id: s.menuItems.id, name: s.menuItems.name, alt: s.menuItems.nameUr, active: s.menuItems.isActive, price: s.menuItems.basePrice, category: s.categories.name }).from(s.menuItems).innerJoin(s.categories, eq(s.categories.id, s.menuItems.categoryId)).orderBy(asc(s.menuItems.sortOrder));
}
const categories = async () => (await getDb()).select({ id: s.categories.id, name: s.categories.name }).from(s.categories).where(eq(s.categories.isActive, true));
const cell = (c: Col, v: string | number | null | undefined) => (v === null || v === undefined || v === "" ? "" : c.type === "money" ? money(Number(v)) : c.type === "pct" ? `${v}%` : v);
/** The website is a copy: what the till on the shop PC sells from is its own database. */
export const websiteWarning = () => (runtimeEnv("SYNC_KEY") && !runtimeEnv("CRSP_DESKTOP") ? ["This changes the website only. The till on the shop PC keeps its own copy, and its next sync can overwrite this: make the same change there too."] : []);
const waiting = (card: Card) => ({ card, tell: "A card with Approve / Reject is on the person's screen. NOTHING is changed yet. Say what will change and ask them to approve." });

const tool = <S extends z.ZodObject>(name: string, needs: Permission[], description: string, schema: S, run: (a: z.infer<S>, session: Session, photos: string[], file: Attached) => Promise<unknown>): Tool => ({ name, needs, description, schema, run: run as unknown as Run });
const change = <S extends z.ZodObject>(kind: Change["kind"], description: string, schema: S, make: (a: z.infer<S>, session: Session, photos: string[], file: Attached) => Promise<{ change: Change; title: string; lines: string[]; image?: string; warnings?: string[]; local?: boolean }>): Tool =>
  tool(`propose_${kind}`, [NEEDS[kind]], `${description} Only shows a card for approval.`, schema, async (a, session, photos, file) => {
    const m = await make(a, session, photos, file);
    return waiting(await propose(session, m.change, { title: m.title, lines: m.lines, image: m.image, warnings: [...(m.warnings ?? []), ...(m.local ? [] : websiteWarning())] }));
  });
/** The website as a visitor gets it. */
const site = async () => { const [m, look, popular] = await Promise.all([loadPublicMenu(), siteLook(), popularItemIds().catch((): string[] => [])]); return { items: m.items, picks: look.picks, popular }; };
const onWebsite = () => { if (runtimeEnv("CRSP_DESKTOP")) throw new Ask("This is the shop PC. Photos and Popular are changed in the admin on the website (crspofficial.com/admin)."); };
const REPORT_KEYS = REPORTS.filter((r) => r.key !== "customers"); // has its own tool, which hides most of the phone number

const TOOLS: Tool[] = [
  tool("dashboard", ["dashboard.view", "money.view"], "Sales, orders, average order, top items, payment methods and alerts for a period, with the period before it.", z.object(range), async (a, session) => {
    const { from, to } = await days(session, a);
    const d = await loadDashboard([session.branchId], from, to);
    return new Shown({ from, to, sales: money(d.sales), orders: d.orders, averageOrder: money(d.aov), tax: money(d.tax), previousPeriod: { sales: money(d.prevSales), orders: d.prevOrders }, topItems: d.top.map((t) => ({ ...t, revenue: money(t.revenue) })), payments: d.methods.map((m) => ({ name: m.name, value: money(m.value) })), orderTypes: d.types.map((t) => ({ ...t, value: money(t.value) })), alerts: d.alerts }, salesVisual(d, businessDate()));
  }),
  tool("profit", ["report.financial"], "Profit and loss: sales without tax, refunds, food cost, expenses and net profit. Up to 62 days also gives every day.", z.object(range), async (a, session) => {
    const { from, to } = await days(session, a);
    const len = eachDay(from, to).length;
    const [p, before, sad] = await Promise.all([loadPnl(session.branchId, from, to), loadPnl(session.branchId, addDays(from, -len), addDays(from, -1)), loadSadqa([session.branchId], from, to)]);
    const daily = len <= 62 ? (await dailyProfit(session.branchId, from, to)).filter((d) => d.orders || d.expenses) : null;
    return new Shown({
      from, to, orders: p.orders, salesWithoutTax: money(p.revenue), refunds: money(p.refunded), discountsGiven: money(p.discount), foodCost: money(p.foodCost), foodCostPercent: p.foodCostPct, grossProfit: money(p.grossProfit),
      expenses: p.expenses.map((e) => ({ name: e.name, amount: money(e.total) })), totalExpenses: money(p.expenseTotal), netProfit: money(p.net), sadqaSetAsideNotInExpenses: money(sad.totalSet),
      note: p.foodCost === 0 && p.orders ? "Food cost is zero: recipes are missing, so the real profit is LOWER than this. Say so." : undefined,
      daily: daily?.map((d) => ({ date: d.date, orders: d.orders, sales: money(d.revenue), foodCost: money(d.foodCost), expenses: money(d.expenses), net: money(d.net) })),
    }, profitVisual(from, to, p, before, daily, businessDate()));
  }),
  tool("compare", ["dashboard.view", "money.view"], "Puts two periods side by side: sales, orders, average bill, profit, items. Use it for any 'this week against last week', 'today against yesterday' or 'which was better' question.", z.object({ from: day, to: day, againstFrom: day, againstTo: day }), async (a, session) => {
    const [x, y] = [await days(session, { from: a.from, to: a.to }, 400), await days(session, { from: a.againstFrom, to: a.againstTo }, 400)];
    const profit = session.can("report.financial"), b = session.branchId;
    const [d1, d2, p1, p2] = await Promise.all([loadDashboard([b], x.from, x.to), loadDashboard([b], y.from, y.to), profit ? loadPnl(b, x.from, x.to) : null, profit ? loadPnl(b, y.from, y.to) : null]);
    const side = (d: typeof d1, p: typeof p1) => ({ from: d.from, to: d.to, sales: money(d.sales), orders: d.orders, averageOrder: money(d.aov), foodCost: p ? money(p.foodCost) : undefined, expenses: p ? money(p.expenseTotal) : undefined, netProfit: p ? money(p.net) : undefined, topItems: d.top.map((t) => ({ name: t.name, qty: t.qty })) });
    return new Shown({ first: side(d1, p1), second: side(d2, p2), salesDifference: money(d1.sales - d2.sales), profitDifference: p1 && p2 ? money(p1.net - p2.net) : undefined }, compareVisual(d1, d2, p1, p2, businessDate()));
  }),
  tool("periods", ["dashboard.view", "money.view"], "All months (or weeks) against each other in ONE view: sales, orders, average bill, expenses and profit of each, with the change against the one before. Use this alone for 'compare the months', 'month by month', 'how is each month going', 'which month was best'. It counts full days up to yesterday and says which months are not complete.", z.object({ unit: z.enum(["month", "week"]).default("month"), ...range }), async (a, session) => {
    const y = addDays(businessDate(), -1), r = await days(session, a), to = r.to > y ? y : r.to;
    if (r.from > to) throw new Ask("There is no full day of sales in this period yet");
    const all = eachDay(r.from, to), key = (d: string) => (a.unit === "month" ? d.slice(0, 7) : addDays(d, -((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7))); // weeks start on Monday
    const groups = [...Map.groupBy(all, key)].slice(-12), pnl = session.can("report.financial");
    const got = await Promise.all(groups.map(async ([k, d]) => { const from = d[0], end = d.at(-1)!, p = await loadPnl(session.branchId, from, end); return { k, from, end, days: d.length, full: d.length === (a.unit === "week" ? 7 : new Date(Date.UTC(Number(k.slice(0, 4)), Number(k.slice(5, 7)), 0)).getUTCDate()), p }; }));
    const board: Board = {
      unit: a.unit, metrics: [{ key: "sales", label: "Sales", money: true, good: "up" }, ...(pnl ? [{ key: "profit", label: "Profit", money: true, good: "up" as const }] : []), { key: "orders", label: "Orders", money: false, good: "up" }, { key: "bill", label: "Average bill", money: true, good: "up", average: true }, ...(pnl ? [{ key: "expenses", label: "Expenses", money: true, good: "down" as const }] : [])],
      periods: got.map((g) => ({ label: a.unit === "month" ? niceDate(g.k) : span(g.from, g.end), days: g.days, full: g.full, values: { sales: g.p.gross, orders: g.p.orders, bill: g.p.orders ? Math.round(g.p.gross / g.p.orders) : 0, ...(pnl ? { profit: g.p.net, expenses: g.p.expenseTotal } : {}) } })),
    };
    const per = (v: number, d: number) => money(Math.round(v / d));
    return new Shown({ from: groups[0][1][0], to, tell: "The person sees one card where they switch between these figures. Do not repeat the list. Compare unequal periods per day.", periods: got.map((g, i) => ({ period: board.periods[i].label, days: g.days, complete: g.full, sales: money(g.p.gross), salesPerDay: per(g.p.gross, g.days), orders: g.p.orders, ordersPerDay: Math.round(g.p.orders / g.days), averageBill: money(board.periods[i].values.bill), ...(pnl ? { expenses: money(g.p.expenseTotal), netProfit: money(g.p.net), netProfitPerDay: per(g.p.net, g.days) } : {}) })) }, boardVisual(groups[0][1][0], to, board));
  }),
  tool("analyse", ["report.sales", "money.view"], "Works out ANY question about sales that the other tools do not answer directly. Split by date, month, weekday, hour, item, category, size, order type, payment, cashier or customer (one or two at once), filter, sort, and take the top or bottom. Examples: busiest hour; best weekday for burgers; which cashier sells most deals; what is bought together with fries; best customer; slowest items on Sundays; average order for delivery.", z.object({ ...range, ...analyseArgs }), async (a, session) => {
    const r = await analyse(session, { ...a, ...(await days(session, a)) });
    if ("problem" in r) throw new Ask(r.problem);
    return r.visual ? new Shown(r.data, r.visual) : r.data;
  }),
  tool("query", ["money.view", "report.sales"], "For a question no other tool answers: one PostgreSQL SELECT over the shop's records, read-only. Money is in rupees, days are dates of Pakistan. Leave out voided and held orders unless they are the question. Name every column in plain words. At most 100 rows come back, so let the database do the sums, groups and sorting.", z.object({
    title: z.string().min(3).max(80).describe("What it works out, in a few plain English words; the person sees it"), sql: z.string().min(10).max(4000), moneyColumns: z.array(z.string()).max(10).optional().describe("Names of the result columns that are rupees"), chart: z.enum(["none", "bars", "columns"]).optional().describe("columns = over time, bars = a ranking"),
  }), async (a, session) => {
    const x = await query(session, a);
    if ("problem" in x) throw new Ask(x.problem);
    return x.visual ? new Shown(x.data, x.visual) : x.data;
  }),
  tool("customers", ["customer.view"], "Customers: how many there are, how many came back, and a list with name, orders, money spent, last order, points and notes. Search by name or phone. Only the last 3 digits of a phone are given.", z.object({ search: z.string().max(60).optional(), sort: z.enum(["orders", "spend", "recent"]).optional() }), async (a, session) => {
    const c = await office.customers(session, a);
    const data = { customers: c.total, haveOrdered: c.ordered, cameBack: c.repeat, list: c.list.map((x) => ({ ...x, spent: c.money ? money(x.spent) : undefined })) };
    return c.list.length ? new Shown(data, customersVisual(c, !!a.search)) : data;
  }),
  tool("orders", ["dashboard.view"], "Single orders, newest first (up to 40): number, time punched, items, total, payment, customer, who punched it, who cancelled it, status. Filter by order number, customer, item or status.", z.object({ ...range, orderNo: z.string().max(30).optional(), customer: z.string().max(60).optional(), item: z.string().max(60).optional(), status: z.enum(["open", "paid", "preparing", "ready", "completed", "voided", "refunded", "held"]).optional() }), async (a, session) => office.orderList(session, { ...a, ...(await days(session, a)) })),
  tool("staff", ["staff.view"], "Everybody who works here: name, role, active or not, and salary if this login may see it.", z.object({}), async (_, session) => office.staffList(session)),
  tool("attendance", ["attendance.manage"], "Attendance per person for a period: present, late, absent, leave, hours, weekly schedule. For a single day also the clock-in and clock-out times.", z.object(range), async (a, session) => { const { from, to } = await days(session, a, 100); return office.attendance(session, from, to); }),
  tool("payroll", ["staff.salary_view"], "Salaries of one month: days worked, advances, deductions, bonuses and what is to be paid to each person.", z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use YYYY-MM") }), async (a, session) => office.payroll(session, a.month)),
  tool("expenses", ["expense.create"], "Expenses of a period: total, per category, and the entries.", z.object(range), async (a, session) => { const { from, to } = await days(session, a); return office.expenses(session, from, to); }),
  tool("purchases", ["purchasing.manage"], "Purchase bills with their lines, and payments to suppliers, in a period.", z.object(range), async (a, session) => { const { from, to } = await days(session, a); return office.purchases(session, from, to); }),
  tool("day_end", ["report.financial"], "Cash of one day: received per payment method, cash out, bank deposit, cash that should be left, and every cashier shift with over or short.", z.object({ date: day }), async (a, session) => office.dayEnd(session, a.date)),
  tool("deliveries", ["delivery.assign"], "Deliveries, riders and the cash riders still hold.", z.object({}), async (_, session) => office.deliveries(session)),
  tool("tax_invoices", ["settings.tax_authority"], "FBR / PRA invoices: how many are sent, waiting or failed, and the errors.", z.object({}), async (_, session) => office.taxInvoices(session)),
  tool("setup", [], "The settings: payment methods, tax rules, delivery charges, loyalty, promo codes, website orders open or closed, tills, printers, kitchen stations, branches, roles and what each role may do.", z.object({}), async (_, session) => office.setup(session)),
  tool("activity", ["audit.view"], "Log of who did what in the software, newest first (up to 80).", z.object({ ...range, person: z.string().max(60).optional() }), async (a, session) => { const { from, to } = await days(session, a); return office.activity(session, from, to, a.person); }),
  tool("plan", ["menu.view"], "Shows a plan as one clear card: the aim, up to three offers or deals, the steps with day and person, and how to see that it works. Use it for EVERY request for a plan, a deal, an offer, a campaign, a strategy or 'how do I raise/reduce/improve …'. Look at the records first. The software works out what the items cost apart, the saving, the food cost and what is left: read its answer, and call it again with a better price if something stands under careful. The last call is the one the person sees.", z.object({
    title: z.string().min(3).max(70).describe("Short name of the plan"), goal: z.string().min(10).max(240).describe("The aim in one sentence, with the figure from the record it starts from"), when: z.string().max(60).optional().describe("Period, like 31 Dec – 3 Jan"),
    offers: z.array(z.object({ name: z.string().min(2).max(40), price: z.number().positive().max(100_000).describe("Rupees for the whole deal"), items: z.array(z.object({ item: z.string().describe("Exact name on the menu"), qty: z.number().int().min(1).max(50) })).min(1).max(8) })).max(3).default([]).describe("Only for a deal or offer made of menu items"),
    steps: z.array(z.object({ when: z.string().min(1).max(40), who: z.string().max(40).optional(), what: z.string().min(5).max(200).describe("One thing to do, concrete") })).min(2).max(7), checks: z.array(z.string().min(5).max(160)).min(1).max(3).describe("What to look at in the record afterwards, with the figure to beat"),
  }), async (a, session) => {
    const items = (await menu()).filter((m) => m.active);
    const { visual, careful } = await planOf(session, { ...a, offers: a.offers.map((o) => ({ ...o, items: o.items.map((x) => ({ item: pick("menu item", x.item, items), qty: x.qty })) })) });
    return new Shown({ tell: "The person sees the whole plan as a card. Do not write it out again and do not talk about the card or about approving: say in at most 3 short lines why this plan, from the figures, and what is uncertain.", offers: visual.plan!.offers.map((o) => ({ name: o.name, price: rupees(o.price), boughtApart: rupees(o.apart), guestSaves: `${rupees(o.saves)} (${o.off}%)`, foodCost: o.cost === undefined ? "not known" : `${rupees(o.cost)} (${o.foodPct}%)`, leftAfterFood: o.left === undefined ? undefined : rupees(o.left) })), careful }, visual);
  }),
  tool("make_pdf", [], "Call this when the person asks for a PDF. The software makes it from this answer and its cards, or from the previous answer if this one has no cards.", z.object({}), async () => ({ tell: "A PDF button is on the screen under this answer. Say so in one short line." })),
  tool("report", [], `Any report of the software. Keys: ${REPORT_KEYS.map((r) => `${r.key} (${r.description})`).join("; ")}`, z.object({ key: z.enum(REPORT_KEYS.map((r) => r.key) as [string, ...string[]]), ...range }), async (a, session) => {
    const def = REPORT_KEYS.find((r) => r.key === a.key)!;
    if (!session.can(def.permission)) throw new Ask("This person's login may not see that report");
    const { from, to } = await days(session, a, 400);
    const r = await def.run({ branchIds: [session.branchId], from, to });
    const show = (row: Record<string, string | number | null>) => Object.fromEntries(r.columns.map((c) => [c.label, cell(c, row[c.key])]));
    return { from, to, rows: r.rows.slice(0, 60).map(show), totalRows: r.rows.length, totals: r.totals && show(r.totals) };
  }),
  tool("stock", ["inventory.view"], "Stock of every ingredient now or at the end of an earlier day, with unit, reorder level, daily use and days left. Also the list of exact ingredient names.", z.object({ at: day.optional() }), async (a, session) => {
    const cost = session.can("report.inventory") || session.can("inventory.recipes");
    return (await loadStock(session.branchId, a.at)).map((i) => ({ name: i.name, qty: round(i.qty), unit: i.unit, reorderAt: i.reorder, low: i.low || undefined, usedPerDay: i.perDay ? round(i.perDay) : undefined, daysLeft: i.daysLeft === null ? undefined : Math.round(i.daysLeft), costPerUnit: cost ? money(i.avgCost) : undefined }));
  }),
  tool("stock_history", ["inventory.view"], "One ingredient over a period: opening stock, bought, sold, wasted, counted, adjusted, closing stock, and the entries behind them. Use it to check a claim such as 'on day one we had 50 kg'.", z.object({ ingredient: z.string(), ...range }), async (a, session) => {
    const { from, to } = await days(session, a);
    const book = await ingredientBook(), ing = pick("ingredient", a.ingredient, book.ings);
    const h = await stockStory(session.branchId, ing.id, from, to);
    return { ingredient: ing.name, unit: book.code(ing.baseUnitId), from, to, opening: round(h.opening), movements: h.byType.map((t) => ({ ...t, qty: round(t.qty) })), closing: round(h.closing), now: round(h.current), entries: h.rows.map((r) => ({ ...r, qty: round(r.qty) })) };
  }),
  tool("day_checklist", ["inventory.view"], "For each day: number of orders, purchase bills, expenses, stock counts and wastage entries. Use it after a bill or stock is given, to find days that were left out.", z.object(range), async (a, session) => {
    const { from, to } = await days(session, a, 120);
    return { from, to, days: await dayChecklist(session.branchId, from, to) };
  }),
  tool("weather", ["dashboard.view"], "Weather at the shop in Mianwali: now, and for today and the next two days (coldest, warmest, sky, chance of rain, and at 1 pm and 8 pm). Use it when they ask about the weather, what to post or promote, or what to prepare for the coming days.", z.object({}), async () => {
    if (!hasWeather()) throw new Ask("The weather is not set up on this computer (WEATHER_API_KEY is missing)");
    const w = await weather();
    if (!w) throw new Ask("The weather service did not answer. Say so, and go on without it.");
    return w;
  }),
  tool("watch", ["dashboard.view", "money.view", "report.sales"], "Keeps an eye on the shop: learns from its own 28 days before what is normal (sales per weekday, orders, busy hours, cancelled orders, discounts, kitchen time) and lists what does not fit in the days asked for: weak days, hours without any order punched, orders punched twice, cancelled orders and items by person, unusual discounts, orders never closed, cash short, slow kitchen, items that stopped selling, missing clock-outs. Use it for how the shop is running, performance, punching, mistakes, or what needs attention. Leave the days out for the last 7 full days.", z.object(range), async (a, session) => {
    if (!a.from && !a.to) return watch(session);
    return watch(session, await days(session, { from: a.from ?? addDays(a.to!, -6), to: a.to }, 100));
  }),
  tool("check_records", ["inventory.view"], "Looks for records that do not fit together: stock below zero, double bills, odd prices, counts that came out short, items sold without a recipe, missing days.", z.object(range), async (a, session) => {
    const { from, to } = await days(session, a, 400);
    return { from, to, problems: await doubts(session.branchId, from, to, session.can("money.view")) };
  }),
  tool("restock", ["inventory.view"], "For goods that arrived, are being added again, or are about to be ordered: which stock items it can be, how much goes out per day here, how many days the present stock and the new quantity last, the last bill, and what still has to be asked. Call it as soon as goods are named, even before the size or quantity is known, and again with every new detail.", z.object({ item: z.string().trim().min(1).max(80).describe("As they said it, e.g. cold drink"), size: z.string().max(30).optional().describe("e.g. 350 ml, 1.5 l"), quantity: z.number().positive().max(1_000_000).optional().describe("How many arrived: pieces, or cartons when perPack is given; g or ml for goods kept in g or ml"), perPack: z.number().positive().max(10_000).optional().describe("Pieces in one carton. 1 when they said single pieces. Never assume it") }), async (a, session) => restock(session.branchId, a, session.can("money.view"))),
  tool("missing_data", ["inventory.view"], "How complete the shop's own data is, in percent and part by part (stock, real purchase prices, recipes, bills, expenses, salaries), and which names or periods are still missing, the most important first.", z.object({}), async (_, session) => {
    const m = await missingData(session);
    return { complete: `${m.percent}%`, parts: m.parts.map((p) => ({ part: p.label, done: `${p.done} of ${p.total}`, stillMissing: p.missing.slice(0, 40), more: Math.max(0, p.missing.length - 40) || undefined, why: p.why, sheetToFillIn: p.sheet ? "on the start screen of this page" : undefined })) };
  }),
  tool("dummy_data", ["money.view"], "Records that look like tests or doubles, with the reason and a ref for propose_remove_dummy, and things that look like dummy data but are not.", z.object({}), async (_, session) => {
    const f = await suspects(session);
    return { found: f.list.length, suspects: f.list.map((x) => ({ ref: x.id.slice(0, 8), what: x.kind, name: x.name, why: x.why, remove: x.canRemove ? "possible here" : "only by hand on its own page" })), notDummy: f.notDummy, searched: "names, notes and descriptions with words like test or demo, orders of Rs 0, impossible phone numbers, stock items nothing uses" };
  }),
  tool("menu", ["menu.view"], "All menu items with exact name, category, price and whether they are on the menu.", z.object({}), async () => (await menu()).map((m) => ({ name: m.name, category: m.category, price: money(m.price), onMenu: m.active }))),
  tool("recipe_costs", ["inventory.recipes"], "Recipe cost and food cost percent of each menu item.", z.object({}), async (_, session) => (await loadRecipes(session.branchId)).map((r) => ({ name: r.name, price: money(r.price), cost: r.lines.length ? money(r.cost) : "no recipe", foodCostPercent: r.pct }))),
  tool("sadqa", ["sadqa.view"], "Sadqa set aside and given in a period, what is still owed overall, and the percentage on each item.", z.object(range), async (a, session) => {
    const { from, to } = await days(session, a);
    const [r, b, rules] = await Promise.all([loadSadqa([session.branchId], from, to), sadqaBalance([session.branchId]), loadSadqaRules()]);
    // the list below stops at 31 days: the best and worst day and the months are worked out here, over every day
    const full = r.days.filter((d) => d.date < businessDate()).sort((x, y) => y.amount - x.amount), one = (d?: (typeof full)[number]) => d && { date: d.date, amount: money(d.amount) };
    const months = [...new Set(r.days.map((d) => d.date.slice(0, 7)))].sort().map((m) => { const x = r.days.filter((d) => d.date.startsWith(m)), amount = x.reduce((t, d) => t + d.amount, 0), sales = x.reduce((t, d) => t + d.sales, 0); return { month: m, amount: money(amount), salesOfItemsWithSadqa: money(sales), averagePercent: sales ? Math.round((amount / sales) * 1000) / 10 : 0 }; });
    return { from, to, setAside: money(r.totalSet), given: money(r.totalGiven), owedOverall: money(b.owed), months, highestDay: one(full[0]), lowestDay: one(full.at(-1)), daysCounted: r.days.length, latestDaysOnly: r.days.slice(0, 31).map((d) => ({ date: d.date, amount: money(d.amount) })), note: "percentages are today's rules; older sales kept the percentage of their own day (see averagePercent of the month)", percentages: rules.rules.filter((x) => x.active).map((x) => ({ item: x.name, percent: x.percent })) };
  }),
  tool("sadqa_what_if", ["sadqa.view", "money.view"], "What sadqa would have cost over past sales at another percentage, against what was really set aside. items: 'all' = every item, 'current' = only items that have a sadqa rule now.", z.object({ percent: z.number().min(0).max(100), items: z.enum(["all", "current"]), ...range }), async (a, session) => {
    const { from, to } = await days(session, a);
    const ids = a.items === "all" ? null : (await loadSadqaRules()).rules.filter((r) => r.active).map((r) => r.itemId);
    const w = await sadqaWhatIf(session.branchId, from, to, a.percent, ids);
    return new Shown({ from, to, salesCounted: money(w.sales), reallySetAside: money(w.actual), wouldHaveBeen: money(w.wouldBe), difference: money(w.wouldBe - w.actual) }, sadqaVisual(from, to, a.percent, w));
  }),
  tool("suppliers", ["purchasing.manage"], "Suppliers with exact names and what is owed to them.", z.object({}), async () => (await (await getDb()).select().from(s.suppliers).where(eq(s.suppliers.isActive, true))).map((x) => ({ name: x.name, owed: money(x.balance), importer: x.isImporter }))),

  change("opening_stock", "Sets what stock there was at the START of a past day ('on day one we had…'). The software books the difference and recalculates.", z.object({ date: day, lines: z.array(z.object({ ingredient: z.string(), qty: z.number().min(0), unit: z.string() })).min(1).max(40) }), async (a, session) => {
    if (a.date > businessDate()) throw new Ask("That day is in the future");
    const book = await ingredientBook();
    const rows = a.lines.map((l) => ({ l, ...book.line(l.ingredient, l.qty, l.unit) }));
    if (new Set(rows.map((r) => r.ing.id)).size !== rows.length) throw new Ask("The same ingredient is in the list twice. Ask which quantity is right.");
    const stories = await Promise.all(rows.map((r) => stockStory(session.branchId, r.ing.id, a.date, businessDate())));
    const warnings: string[] = [];
    const lines = rows.map((r, i) => {
      const st = stories[i], unit = book.code(r.ing.baseUnitId), counted = st.byType.some((t) => t.type === "count"), diff = r.base - st.opening;
      if (counted) warnings.push(`${r.ing.name} was counted by hand after ${a.date}: the past is corrected, today's quantity stays as it is.`);
      return `${r.ing.name}: ${round(st.opening)} → ${round(r.base)} ${unit} on ${a.date}${counted ? "" : ` (today ${round(st.current)} → ${round(st.current + diff)} ${unit})`}`;
    });
    return { change: { kind: "opening_stock", date: a.date, lines: rows.map((r) => ({ ingredientId: r.ing.id, base: r.base })) }, title: `Opening stock on ${a.date}`, lines, warnings };
  }),
  change("stock_count", "Sets the stock that is on the shelf NOW, after a real count.", z.object({ lines: z.array(z.object({ ingredient: z.string(), qty: z.number().min(0), unit: z.string() })).min(1).max(100) }), async (a, session) => {
    const book = await ingredientBook(), stock = await loadStock(session.branchId);
    const rows = a.lines.map((l) => ({ l, ...book.line(l.ingredient, l.qty, l.unit) }));
    return { change: { kind: "stock_count", lines: rows.map((r) => ({ ingredientId: r.ing.id, qty: r.l.qty, unitId: r.unit.id })) }, title: "Stock count today", lines: rows.map((r) => `${r.ing.name}: ${round(stock.find((x) => x.id === r.ing.id)?.qty ?? 0)} → ${round(r.base)} ${book.code(r.ing.baseUnitId)}`), warnings: websiteWarning().map(() => "If the shop PC app is in use, its next sync writes its own quantity over this one: enter the count in the AI Assistant on the shop PC instead.") };
  }),
  change("wastage", "Records stock that was thrown away or lost, today.", z.object({ ingredient: z.string(), qty: z.number().positive(), unit: z.string(), reason: z.string(), note: z.string().max(200).optional() }), async (a) => {
    const book = await ingredientBook(), r = book.line(a.ingredient, a.qty, a.unit);
    const reasons = await (await getDb()).select({ id: s.reasonCodes.id, name: s.reasonCodes.label }).from(s.reasonCodes).where(eq(s.reasonCodes.kind, "wastage"));
    const m = matchName(a.reason, reasons);
    if (!m.hit) throw new Ask(`Choose one of these reasons: ${reasons.map((x) => x.name).join(", ")}`);
    return { change: { kind: "wastage", ingredientId: r.ing.id, qty: a.qty, unitId: r.unit.id, reasonCodeId: m.hit.id, note: a.note ?? "" }, title: "Record wastage", lines: [`${r.ing.name}: −${a.qty} ${r.unit.code}`, `Reason: ${m.hit.name}`, ...(a.note ? [a.note] : [])] };
  }),
  change("purchase", "Enters a supplier's bill: adds the goods to stock on the bill's date and to what is owed to the supplier. Needs the supplier, the date on the bill, and quantity, unit and line total for every line. Never invent a missing value: ask.", z.object({
    supplier: z.string().trim().min(1).max(80), newSupplier: z.boolean().optional().describe("true only after the person said this is a new supplier"), billDate: day, billTotalRupees: z.number().min(0).optional().describe("The total printed on the bill, if any"), note: z.string().max(150).optional(),
    lines: z.array(z.object({ ingredient: z.string(), qty: z.number().positive(), unit: z.string(), totalRupees: z.number().min(0), batchNo: z.string().max(40).optional(), expiry: day.optional() })).min(1).max(40),
  }), async (a, session) => {
    if (a.billDate > businessDate()) throw new Ask("The bill date is in the future: check it");
    const [book, suppliers] = await Promise.all([ingredientBook(), (await getDb()).select({ id: s.suppliers.id, name: s.suppliers.name }).from(s.suppliers).where(eq(s.suppliers.isActive, true))]);
    const m = matchName(a.supplier, suppliers);
    if (!m.hit && m.close.length && !a.newSupplier) throw new Ask(`Supplier "${a.supplier}" is not clear. Existing: ${m.close.join(", ")}. Ask if it is one of these or a new one (then set newSupplier).`);
    const rows = a.lines.map((l) => ({ l, ...book.line(l.ingredient, l.qty, l.unit) }));
    for (const r of rows) if (r.ing.isImported && (!r.l.batchNo || !r.l.expiry)) throw new Ask(`${r.ing.name} is imported: ask for its batch number and expiry date`);
    const total = rows.reduce((x, r) => x + Math.round(r.l.totalRupees * 100), 0);
    const warnings: string[] = [];
    if (a.billTotalRupees !== undefined && Math.abs(a.billTotalRupees * 100 - total) > 100) warnings.push(`The lines add up to ${money(total)}, but the bill says ${money(Math.round(a.billTotalRupees * 100))}. Check before approving.`);
    if (m.hit) { const twin = await samePurchase(session.branchId, m.hit.id, a.billDate, rows.reduce((x, r) => x + Math.round(r.l.totalRupees * 100), 0)); if (twin) warnings.push(`${twin} has the same supplier, date and total: this bill may already be entered.`); }
    for (const r of rows) { const each = (r.l.totalRupees * 100) / r.base; if (r.ing.avgCost > 0 && (each > r.ing.avgCost * 1.6 || each < r.ing.avgCost * 0.5)) warnings.push(`${r.ing.name}: ${money(Math.round(each))} per ${book.code(r.ing.baseUnitId)}, usually about ${money(r.ing.avgCost)}. Check the quantity and price.`); }
    const use = await usage(session.branchId, rows.map((r) => r.ing.id)), stock = await loadStock(session.branchId);
    const long = (r: (typeof rows)[number]) => { const l = lasts(Math.max(0, stock.find((x) => x.id === r.ing.id)?.qty ?? 0) + r.base, use.get(r.ing.id)?.days ?? []); return l ? `, with what is in stock enough for about ${l.days} day${l.days === 1 ? "" : "s"}` : ""; };
    return {
      change: { kind: "purchase", supplierId: m.hit?.id ?? null, supplierName: m.hit?.name ?? a.supplier, billDate: a.billDate, note: ["AI assistant", a.note].filter(Boolean).join(": "), lines: rows.map((r) => ({ ingredientId: r.ing.id, qty: r.l.qty, unitId: r.unit.id, totalRupees: r.l.totalRupees, batchNo: r.l.batchNo, expiry: r.l.expiry })) },
      title: `Bill from ${m.hit?.name ?? `${a.supplier} (new supplier)`}, ${a.billDate}`, lines: [...rows.map((r) => `${r.ing.name}: +${r.l.qty} ${r.unit.code}, ${money(Math.round(r.l.totalRupees * 100))}${long(r)}`), `Total ${money(total)}, added to what you owe this supplier`], warnings,
    };
  }),
  change("menu_show", "Takes items off the menu (till and website) or puts them back. Old orders keep them.", z.object({ items: z.array(z.string()).min(1).max(60), show: z.boolean().describe("false = remove from the menu, true = put back") }), async (a) => {
    const all = await menu(), items = a.items.map((i) => pick("menu item", i, all.filter((m) => m.active !== a.show).length ? all.filter((m) => m.active !== a.show) : all));
    return { change: { kind: "menu_show", itemIds: [...new Set(items.map((i) => i.id))], show: a.show }, title: a.show ? "Put back on the menu" : "Remove from the menu", lines: items.map((i) => `${i.name} (${i.category}, ${money(i.price)})`) };
  }),
  change("menu_sold_out", "Marks items sold out for now, or available again. They stay on the menu.", z.object({ items: z.array(z.string()).min(1).max(60), soldOut: z.boolean() }), async (a) => {
    const all = (await menu()).filter((m) => m.active), items = a.items.map((i) => pick("menu item", i, all));
    return { change: { kind: "menu_sold_out", itemIds: [...new Set(items.map((i) => i.id))], soldOut: a.soldOut }, title: a.soldOut ? "Mark sold out" : "Mark available", lines: items.map((i) => i.name) };
  }),
  change("sadqa_percent", "Changes the sadqa percentage for future sales. items: 'current' = items that have a rule now, 'all' = every menu item, or a list of names.", z.object({ percent: z.number().min(0).max(100), items: z.union([z.enum(["current", "all"]), z.array(z.string()).min(1).max(100)]) }), async (a) => {
    const [{ rules }, all] = await Promise.all([loadSadqaRules(), menu()]);
    const active = all.filter((m) => m.active), has = new Map(rules.filter((r) => r.active).map((r) => [r.itemId, r.percent]));
    const items = a.items === "all" ? active : a.items === "current" ? all.filter((m) => has.has(m.id)) : a.items.map((i) => pick("menu item", i, active));
    if (!items.length) throw new Ask("No item has a sadqa percentage yet. Ask whether it should be on all items or on some.");
    const old = [...new Set(items.map((i) => has.get(i.id) ?? 0))].sort((x, y) => x - y);
    return { change: { kind: "sadqa_percent", itemIds: [...new Set(items.map((i) => i.id))], percent: a.percent }, title: `Sadqa ${old.length === 1 ? `${old[0]}%` : `${old[0]}–${old.at(-1)}%`} → ${a.percent}%`, lines: [`${items.length} item${items.length > 1 ? "s" : ""}: ${items.slice(0, 12).map((i) => i.name).join(", ")}${items.length > 12 ? " …" : ""}`, "Only for sales from now on. Past days keep what was set aside."] };
  }),
  change("menu_price", "Changes the price of one menu item, for sales from now on.", z.object({ item: z.string(), newPrice: z.number().positive().max(1_000_000).describe("Rupees") }), async (a, session) => {
    const m = pick("menu item", a.item, await menu());
    const [own] = await (await getDb()).select({ price: s.branchMenuItems.price }).from(s.branchMenuItems).where(and(eq(s.branchMenuItems.branchId, session.branchId), eq(s.branchMenuItems.itemId, m.id)));
    const old = own?.price ?? m.price, now = Math.round(a.newPrice * 100), step = old ? Math.round(((now - old) / old) * 100) : 0;
    if (now === old) throw new Ask(`${m.name} already costs ${money(old)}.`);
    return { change: { kind: "menu_price", itemId: m.id, oldPaisa: old, newPaisa: now }, title: `${m.name}: new price`, lines: [`${money(old)} → ${money(now)} (${step > 0 ? "+" : ""}${step}%)`, "Only for sales from now on."], warnings: Math.abs(step) >= 40 ? [`That is a change of ${Math.abs(step)}%. Check that no digit is wrong.`] : [] };
  }),
  change("menu_item", "Adds a new item to the menu.", z.object({ name: z.string().trim().min(1).max(80), category: z.string(), price: z.number().positive().max(1_000_000).describe("Rupees") }), async (a) => {
    const cats = await (await getDb()).select({ id: s.categories.id, name: s.categories.name }).from(s.categories).where(eq(s.categories.isActive, true)), cat = pick("category", a.category, cats);
    const same = (await menu()).find((m) => m.name.toLowerCase() === a.name.toLowerCase());
    if (same) throw new Ask(`"${same.name}" already exists (${money(same.price)}, ${same.active ? "on the menu" : "not on the menu"}). Change its price or put it back instead.`);
    return { change: { kind: "menu_item", name: a.name, categoryId: cat.id, priceRupees: a.price }, title: "New menu item", lines: [a.name, `${cat.name}, ${money(Math.round(a.price * 100))}`], warnings: ["It has no recipe yet: until one is added, its sales take nothing from stock and show no food cost."] };
  }),
  change("menu_edit", "Renames a menu item or moves it to another category. The price has its own card.", z.object({ item: z.string(), newName: z.string().trim().min(1).max(80).optional(), category: z.string().optional() }), async (a) => {
    const all = await menu(), m = pick("menu item", a.item, all), cats = await categories(), cat = a.category ? pick("category", a.category, cats) : undefined;
    if (!a.newName && !cat) throw new Ask("Ask what should change: the name or the category.");
    if (a.newName && all.some((x) => x.id !== m.id && x.name.toLowerCase() === a.newName!.toLowerCase())) throw new Ask(`Another item is already called "${a.newName}".`);
    return { change: { kind: "menu_edit", itemId: m.id, name: a.newName, categoryId: cat?.id }, title: `Change ${m.name}`, lines: [...(a.newName ? [`Name: ${m.name} → ${a.newName}`] : []), ...(cat ? [`Category: ${m.category} → ${cat.name}`] : [])], warnings: a.newName && inBanner(m.name) && !inBanner(a.newName) ? ["The big banner of the website finds this dish by its name: with the new name it leaves the banner."] : [] };
  }),
  tool("website_look", ["menu.view"], "What visitors of the website see: which items have a photo (own = put there by the owner, standard = came with the website), the dishes in the big banner, and the three cards under Popular.", z.object({}), async () => {
    const { items, picks, popular } = await site();
    return { popularCards: offers(items, popular, picks).map((i) => i.name), popularChosenBy: picks.length ? "the owner" : "sales of the last 30 days", bigBanner: items.filter((i) => inBanner(i.name)).map((i) => i.name), photos: items.map((i) => ({ item: i.name, photo: ownPhoto(i) ? "own" : imageOf(i) || cardPhoto(i) ? "standard" : "none" })) };
  }),
  change("website_photo", "Puts a photo the person sent in THIS message on one item of the website, in place of the present one, or brings the first photo back. A screenshot only shows which item is meant: never use the screenshot itself as the new photo unless they say so.", z.object({ item: z.string(), photo: z.number().int().min(1).max(3).optional().describe("Which photo of this message is the NEW one: 1 = first"), original: z.boolean().optional().describe("true = take the own photo off, the first one comes back") }), async (a, _session, photos) => {
    onWebsite();
    const { items } = await site(), m = pick("menu item", a.item, items);
    if (a.original) { if (!ownPhoto(m)) throw new Ask(`${m.name} has no photo of its own to take off.`); return { change: { kind: "website_photo", itemId: m.id, file: null }, title: `${m.name}: first photo back`, lines: ["The photo you put there is taken off the website."], local: true }; }
    const src = a.photo ? photos[a.photo - 1] : undefined;
    if (!src) throw new Ask(photos.length ? `Say which photo is the new one: this message has ${photos.length}.` : `No photo came with this message. Name the item (${m.name}) and ask for the new photo.`);
    const file = await keepPhoto(src).catch((e) => { console.error("[ai] photo", e); return null; });
    if (!file) throw new Ask("The photo could not be read or kept. Ask for another one, as JPG or PNG.");
    return { change: { kind: "website_photo", itemId: m.id, file }, title: `${m.name}: new photo on the website`, lines: [ownPhoto(m) || imageOf(m) || cardPhoto(m) ? "It takes the place of the present photo." : "This item had no photo until now."], image: `/api/uploads/${file}`, local: true };
  }),
  change("website_popular", "Chooses which items stand in the cards under Popular on the website, up to three in this order; empty places are filled by what sells. automatic = by sales again.", z.object({ items: z.array(z.string()).max(3).default([]), automatic: z.boolean().optional() }), async (a) => {
    onWebsite();
    const { items, picks, popular } = await site(), now = offers(items, popular, picks).map((i) => i.name).join(", ");
    if (!a.automatic && !a.items.length) throw new Ask("Ask which items they want there.");
    const chosen = a.automatic ? [] : a.items.map((x) => pick("menu item", x, items)), bare = chosen.filter((i) => !cardPhoto(i));
    if (bare.length) throw new Ask(`${bare.map((i) => i.name).join(", ")} has no photo for a big card yet. Ask for a photo first (propose_website_photo).`);
    const off = chosen.filter((i) => !i.available), ids = chosen.map((i) => i.id);
    return { change: { kind: "website_popular", itemIds: ids }, title: a.automatic ? "Popular by sales again" : "Popular on the website", lines: [`Now: ${now}`, `New: ${offers(items, popular, ids).map((i) => i.name).join(", ")}`], warnings: [...off.map((i) => `${i.name} is sold out: it shows only when it is available again.`), ...(chosen.some((i) => !popular.includes(i.id)) ? ['Items that are not among the best sellers carry the word "Recommended", so the page stays true.'] : [])], local: true };
  }),
  change("menu_category", "Adds a new category to the menu.", z.object({ name: z.string().trim().min(1).max(40) }), async (a) => {
    if ((await categories()).some((c) => c.name.toLowerCase() === a.name.toLowerCase())) throw new Ask(`The category "${a.name}" already exists.`);
    return { change: { kind: "menu_category", name: a.name }, title: "New menu category", lines: [a.name] };
  }),
  change("recipe", "Sets what goes into ONE portion of a menu item: the whole recipe, every ingredient with quantity and unit. Also use it when the person says the present recipe is right, so it counts as checked. Never invent a quantity.", z.object({ items: z.array(z.object({ item: z.string(), lines: z.array(z.object({ ingredient: z.string(), qty: z.number().positive(), unit: z.string() })).min(1).max(30) })).min(1).max(60) }), async (a, session) => {
    const [book, all, now] = await Promise.all([ingredientBook(), menu(), loadRecipes(session.branchId)]);
    const sized = new Set((await (await getDb()).select({ i: s.recipes.itemId }).from(s.recipes).where(isNotNull(s.recipes.sizeId))).map((r) => r.i));
    const warnings: string[] = [];
    const items = a.items.map((x) => {
      const m = pick("menu item", x.item, all), rows = x.lines.map((l) => ({ l, ...book.line(l.ingredient, l.qty, l.unit) }));
      if (sized.has(m.id)) throw new Ask(`${m.name} has a recipe for each size: it can only be changed on the Recipes page.`);
      if (new Set(rows.map((r) => r.ing.id)).size !== rows.length) throw new Ask(`${m.name}: an ingredient is there twice. Ask which quantity is right.`);
      const cost = rows.reduce((t, r) => t + r.base * r.ing.avgCost, 0);
      if (m.price && cost > m.price * 0.8) warnings.push(`${m.name}: the ingredients cost ${money(Math.round(cost))} and it sells for ${money(m.price)}. Check the quantities.`);
      return { m, rows, cost, was: now.find((r) => r.id === m.id)?.cost };
    });
    if (new Set(items.map((i) => i.m.id)).size !== items.length) throw new Ask("The same menu item is in the list twice.");
    return { change: { kind: "recipe", items: items.map((i) => ({ itemId: i.m.id, lines: i.rows.map((r) => ({ ingredientId: r.ing.id, qty: r.l.qty, unitId: r.unit.id })) })) }, title: items.length === 1 ? `Recipe of ${items[0].m.name}` : `${items.length} recipes`, lines: [...items.map((i) => `${items.length > 1 ? `${i.m.name}: ` : ""}${i.rows.map((r) => `${r.ing.name} ${r.l.qty} ${r.unit.code}`).join(", ")}${i.was === undefined ? "" : ` (food cost ${money(Math.round(i.was))} → ${money(Math.round(i.cost))})`}`), "Replaces the whole recipe, for sales from now on."], warnings };
  }),
  change("cost_price", "Sets what the shop really pays for ingredients (e.g. chicken Rs 650 per kg), when there is no bill to enter. Many at once is fine.", z.object({ lines: z.array(z.object({ ingredient: z.string(), rupees: z.number().positive().max(10_000_000), per: z.number().positive().default(1), unit: z.string().describe("e.g. 650 rupees per 1 kg; a carton of 24 at 1200 is 1200 per 24 pc") })).min(1).max(100) }), async (a) => {
    const book = await ingredientBook(), rows = a.lines.map((l) => ({ l, ...book.line(l.ingredient, l.per, l.unit) }));
    if (new Set(rows.map((r) => r.ing.id)).size !== rows.length) throw new Ask("The same ingredient is in the list twice. Ask which price is right.");
    const warnings: string[] = [];
    const lines = rows.map((r) => {
      const paisa = Math.round((r.l.rupees * 100) / r.base), unit = book.code(r.ing.baseUnitId);
      if (paisa < 1) throw new Ask(`${r.ing.name}: this price is less than one paisa per ${unit}. Ask if price and quantity are right.`);
      if (r.ing.avgCost > 0 && (paisa > r.ing.avgCost * 3 || paisa < r.ing.avgCost / 3)) warnings.push(`${r.ing.name}: very different from the price until now. Check price and unit.`);
      return { id: r.ing.id, paisa, text: `${r.ing.name}: Rs ${r.l.rupees.toLocaleString("en-PK")} per ${r.l.per === 1 ? "" : `${r.l.per} `}${r.unit.code} (until now Rs ${((r.ing.avgCost * r.base) / 100).toLocaleString("en-PK", { maximumFractionDigits: 2 })})` };
    });
    return { change: { kind: "cost_price", lines: lines.map((l) => ({ ingredientId: l.id, paisa: l.paisa })) }, title: "What you really pay", lines: [...lines.map((l) => l.text), "Food cost uses it for sales from now on. Past days keep the old cost."], warnings };
  }),
  change("ingredient", "Adds a new thing to stock that the shop has never kept before. Look with restock first, so nothing is added twice.", z.object({ name: z.string().trim().min(1).max(80), unit: z.string().describe("g, ml or pc"), rupeesPerUnit: z.number().min(0).max(1_000_000), reorderAt: z.number().min(0).default(0) }), async (a) => {
    const { ings } = await ingredientBook(), { units } = await loadUnits(), u = matchUnit(a.unit, units);
    if (!u) throw new Ask(`Units: ${units.map((x) => x.code).join(", ")}`);
    const like = matchName(a.name, ings), near = like.hit ? [like.hit.name] : like.close;
    if (ings.some((i) => i.name.toLowerCase() === a.name.toLowerCase())) throw new Ask(`"${a.name}" is already in stock.`);
    return { change: { kind: "ingredient", name: a.name, unitId: u.id, paisa: Math.round(a.rupeesPerUnit * 100), reorder: a.reorderAt }, title: "New stock item", lines: [`${a.name}, kept in ${u.code}, ${money(Math.round(a.rupeesPerUnit * 100))} each`], warnings: near.length ? [`Already in stock with a similar name: ${near.slice(0, 5).join(", ")}. Make sure it is not the same thing.`] : [] };
  }),
  change("supplier_payment", "Writes down money that was already paid to a supplier outside the till. It moves no money.", z.object({ supplier: z.string(), amount: z.number().positive().max(100_000_000).describe("Rupees"), method: z.enum(["cash", "bank", "jazzcash", "easypaisa", "cheque"]) }), async (a) => {
    const x = pick("supplier", a.supplier, await (await getDb()).select({ id: s.suppliers.id, name: s.suppliers.name, balance: s.suppliers.balance }).from(s.suppliers).where(eq(s.suppliers.isActive, true))), paid = Math.round(a.amount * 100);
    return { change: { kind: "supplier_payment", supplierId: x.id, amountRupees: a.amount, method: a.method }, title: `Paid to ${x.name}`, lines: [`${money(paid)} by ${a.method}, today`, `Owed to them: ${money(x.balance)} → ${money(x.balance - paid)}`], warnings: paid > x.balance ? ["This is more than what is owed by the record: a bill may be missing."] : [] };
  }),
  change("sadqa_given", "Writes down sadqa that was given.", z.object({ date: day, amount: z.number().positive().max(100_000_000).describe("Rupees"), note: z.string().max(160).default("") }), async (a) => {
    if (a.date > businessDate()) throw new Ask("That date is in the future");
    return { change: { kind: "sadqa_given", date: a.date, amountRupees: a.amount, note: a.note }, title: "Sadqa given", lines: [`${money(Math.round(a.amount * 100))} on ${a.date}`, ...(a.note ? [a.note] : [])] };
  }),
  change("website_orders", "Switches online orders on the website on or off, or changes the hours or the message customers see when it is off. Say only what changes.", z.object({ open: z.boolean().optional(), message: z.string().max(240).optional(), hours: z.string().max(80).optional() }), async (a) => {
    const now = await websiteOrderStatus(), to = { open: a.open ?? now.open, message: a.message ?? now.message, hours: a.hours ?? now.hours };
    if (to.open === now.open && to.message === now.message && to.hours === now.hours) throw new Ask(`Nothing changes: online orders are ${now.open ? "on" : "off"}, hours ${now.hours}.`);
    return { change: { kind: "website_orders", ...to }, title: "Online orders on the website", lines: [`Orders: ${now.open ? "on" : "off"} → ${to.open ? "on" : "off"}`, ...(to.hours !== now.hours ? [`Hours: ${now.hours} → ${to.hours}`] : []), ...(to.message !== now.message ? [`Message when off: ${to.message}`] : [])] };
  }),
  change("order_cancel", "Cancels one order: it stays in the record as cancelled, its stock comes back and its money counts as given back.", z.object({ orderNo: z.string(), date: day, reason: z.string().trim().min(2).max(120).describe("In the person's words. Ask for it") }), async (a, session) => {
    const [o, twin] = await (await getDb()).select().from(s.orders).where(and(eq(s.orders.branchId, session.branchId), eq(s.orders.businessDate, a.date), eq(s.orders.orderNo, a.orderNo.replace(/^#/, "").trim())));
    if (!o || twin) throw new Ask(`There is ${o ? "more than one order" : "no order"} ${a.orderNo} on ${a.date}. Look it up with orders.`);
    if (["voided", "refunded"].includes(o.status)) throw new Ask("This order is already cancelled or refunded.");
    return { change: { kind: "order_cancel", orderId: o.id, reason: a.reason }, title: `Cancel order ${o.orderNo}`, lines: [`${a.date}, ${money(o.total)}, ${o.type.replace("_", " ")}`, `Reason: ${a.reason}`], warnings: ["If it was paid in cash, a shift must be open, and the money counts as given back from that drawer."] };
  }),
  change("remove_dummy", "Removes records the person has SAID are tests, by their refs from dummy_data. Orders become cancelled, expenses are deleted, suppliers, stock items and menu items are hidden.", z.object({ refs: z.array(z.string().min(6)).min(1).max(60) }), async (a, session) => {
    const { list } = await suspects(session);
    const items = [...new Set(a.refs)].map((r) => { const x = list.find((y) => y.id.startsWith(r)); if (!x) throw new Ask(`No suspect with the ref ${r}. Call dummy_data again.`); if (!x.canRemove) throw new Ask(`${x.name} can only be removed by hand on its own page.`); return x; });
    const orders = items.filter((x) => x.kind === "order").length, gone = items.filter((x) => x.kind === "expense").length;
    return { change: { kind: "remove_dummy", items: items.map((x) => ({ what: x.kind as "order", id: x.id, name: x.name.slice(0, 200) })) }, title: `Remove ${items.length} test record${items.length > 1 ? "s" : ""}`, lines: items.map((x) => `${x.name} (${x.kind}: ${x.why})`), warnings: [...(gone ? [`${gone} expense${gone > 1 ? "s are" : " is"} deleted for good. This cannot be undone.`] : []), ...(orders ? ["Orders become cancelled and stay in the record. Cash orders need an open shift, and their cash counts as given back from that drawer."] : [])] };
  }),
  change("expense", "Adds one expense: gas, electricity, rent, repairs, salaries and the like. Goods from a supplier are a purchase, not an expense.", z.object({ category: z.string(), date: day, amount: z.number().positive().max(100_000_000).describe("Rupees"), paidFrom: z.enum(["cash", "bank", "card", "wallet"]), description: z.string().max(200).default("") }), async (a, session) => {
    if (a.date > businessDate()) throw new Ask("That date is in the future");
    const db = await getDb(), cats = await db.select({ id: s.expenseCategories.id, name: s.expenseCategories.name }).from(s.expenseCategories);
    if (!cats.length) throw new Ask("There are no expense categories yet. They are made on the Expenses page.");
    let cat; try { cat = pick("expense category", a.category, cats); } catch { throw new Ask(`Expense categories: ${cats.map((c) => c.name).join(", ")}. Take the one that fits, or ask.`); }
    const paisa = Math.round(a.amount * 100);
    const [twin] = await db.select({ id: s.expenses.id }).from(s.expenses).where(and(eq(s.expenses.branchId, session.branchId), eq(s.expenses.expenseDate, a.date), eq(s.expenses.categoryId, cat.id), eq(s.expenses.amount, paisa))).limit(1);
    return { change: { kind: "expense", categoryId: cat.id, date: a.date, amountRupees: a.amount, source: a.paidFrom, description: a.description }, title: `Expense: ${cat.name}`, lines: [`${money(paisa)} on ${a.date}, paid from ${a.paidFrom}`, ...(a.description ? [a.description] : [])], warnings: twin ? ["The same amount is already entered in this category on this day. It may be the same expense."] : [] };
  }),
  change("remember", "Remembers a fact about the shop for later talks: an explanation the person gave, a rule, a date.", z.object({ fact: z.string().trim().min(3).max(300) }), async (a) => ({ change: { kind: "remember", fact: a.fact }, title: "Remember this", lines: [a.fact], local: true })),
  change("shop_notes", "Learns the shop's background from the text file attached to THIS message (who runs it, rates, costs, staff, decisions, plans), so it is known in every later talk. The whole text is kept as it is, in place of the notes from before. remove = take the present notes away.", z.object({ about: z.array(z.string().min(3).max(140)).max(6).default([]).describe("What is in it, 3 to 6 short lines for the card"), remove: z.boolean().optional() }), async (a, session, _photos, file) => {
    const old = await shopNotes(session);
    if (a.remove) { if (!old) throw new Ask("There are no notes to take away"); return { change: { kind: "shop_notes", name: "", text: "" }, title: "Take the shop's notes away", lines: [`"${old.name}", saved on ${niceDate(old.date)}`], local: true }; }
    if (!file?.text.trim()) throw new Ask("No text came with this message. Ask them to paste the text into the box, or to attach it as a .txt file.");
    if (file.text.trim().length < 200) throw new Ask("That is only a short text: use propose_remember for a single fact.");
    return { change: { kind: "shop_notes", name: file.name, text: file.text.trim() }, title: "Learn the shop's background", lines: [`"${file.name}", about ${Math.round(file.text.trim().split(/\s+/).length / 50) * 50} words`, ...a.about], warnings: old ? [`It takes the place of "${old.name}" from ${niceDate(old.date)}.`] : [], local: true };
  }),
  change("forget", "Forgets a remembered fact.", z.object({ memoryId: z.string() }), async (a, session) => {
    const m = (await memories(session.branchId)).find((x) => x.id === a.memoryId);
    if (!m) throw new Ask("No such remembered fact");
    return { change: { kind: "forget", memoryId: m.id }, title: "Forget this", lines: [m.fact], local: true };
  }),
];

/** For the MCP server (src/mcp/changes): one of the propose_ tools above, by the kind of change. */
export const changeTool = (kind: Change["kind"]) => TOOLS.find((t) => t.name === `propose_${kind}`);

const allowed = (session: Session) => TOOLS.filter((t) => t.needs.every((p) => session.can(p)));
export const toolSpecs = (session: Session): ToolSpec[] => allowed(session).map((t) => {
  const parameters = z.toJSONSchema(t.schema, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
  delete parameters.$schema;
  return { type: "function", function: { name: t.name, description: t.description, parameters } };
});

const MAX_RESULT = 14_000; // characters sent back to the AI: keeps every question cheap
export async function runTool(session: Session, name: string, json: string, photos: string[] = [], file: Attached = null): Promise<{ text: string; card?: Card; data?: unknown; visual?: Visual }> {
  const t = allowed(session).find((x) => x.name === name); // the login's permissions decide, whatever the AI asks for
  if (!t) return { text: "Error: this login may not do that." };
  let raw: unknown;
  try { raw = JSON.parse(json || "{}"); } catch { return { text: "Error: the arguments were not valid JSON." }; }
  const args = t.schema.safeParse(raw);
  if (!args.success) return { text: `Error: ${args.error.issues.slice(0, 4).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}` };
  try {
    const got = await t.run(args.data as Record<string, unknown>, session, photos, file);
    const out = got instanceof Shown ? got.data : got, seen = got instanceof Shown ? got.visual : undefined;
    const visual = seen && { ...seen, period: niceDate(seen.period), charts: seen.charts.map((c) => ({ ...c, points: c.points.map((p) => ({ ...p, label: niceDate(p.label) })) })) };
    const card = (out as { card?: Card } | null)?.card;
    const text = JSON.stringify(out);
    return { text: text.length > MAX_RESULT ? `${text.slice(0, MAX_RESULT)} …(cut: ask for a shorter period)` : text, card, data: card || name === "make_pdf" ? undefined : out, visual };
  } catch (e) {
    if (e instanceof Ask) return { text: `Error: ${e.message}` };
    console.error("[ai] tool", name, e);
    return { text: "Error: the software could not read that." };
  }
}
