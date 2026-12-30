import "server-only";
import { asc, eq } from "drizzle-orm";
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
import { memories, propose, type Card, type Change, NEEDS } from "./proposals";
import type { ToolSpec } from "./provider";
import { analyse, analyseArgs } from "./analyse";
import { query } from "./query";
import * as office from "./office";
import { compareVisual, customersVisual, profitVisual, sadqaVisual, salesVisual, type Visual } from "./visuals";

/** A problem the AI can put right itself (wrong name, missing date): goes back to it as the tool's answer. */
class Ask extends Error {}
/** Data for the AI, with the cards and charts the person sees. */
class Shown { constructor(readonly data: object, readonly visual: Visual) {} }
type Run = (args: Record<string, unknown>, session: Session) => Promise<unknown>;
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
const cell = (c: Col, v: string | number | null | undefined) => (v === null || v === undefined || v === "" ? "" : c.type === "money" ? money(Number(v)) : c.type === "pct" ? `${v}%` : v);
/** The website is a copy: what the till on the shop PC sells from is its own database. */
const websiteWarning = () => (runtimeEnv("SYNC_KEY") && !runtimeEnv("CRSP_DESKTOP") ? ["This changes the website only. The till on the shop PC keeps its own copy, and its next sync can overwrite this: make the same change there too."] : []);
const waiting = (card: Card) => ({ card, tell: "A card with Approve / Reject is on the person's screen. NOTHING is changed yet. Say what will change and ask them to approve." });

const tool = <S extends z.ZodObject>(name: string, needs: Permission[], description: string, schema: S, run: (a: z.infer<S>, session: Session) => Promise<unknown>): Tool => ({ name, needs, description, schema, run: run as unknown as Run });
const change = <S extends z.ZodObject>(kind: Change["kind"], description: string, schema: S, make: (a: z.infer<S>, session: Session) => Promise<{ change: Change; title: string; lines: string[]; warnings?: string[]; local?: boolean }>): Tool =>
  tool(`propose_${kind}`, [NEEDS[kind]], `${description} Only shows a card for approval.`, schema, async (a, session) => {
    const m = await make(a, session);
    return waiting(await propose(session, m.change, { title: m.title, lines: m.lines, warnings: [...(m.warnings ?? []), ...(m.local ? [] : websiteWarning())] }));
  });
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
  tool("orders", ["dashboard.view"], "Single orders, newest first (up to 40): number, time, items, total, payment, customer, cashier, status. Filter by order number, customer, item or status.", z.object({ ...range, orderNo: z.string().max(30).optional(), customer: z.string().max(60).optional(), item: z.string().max(60).optional(), status: z.enum(["open", "paid", "preparing", "ready", "completed", "voided", "refunded", "held"]).optional() }), async (a, session) => office.orderList(session, { ...a, ...(await days(session, a)) })),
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
  tool("check_records", ["inventory.view"], "Looks for records that do not fit together: stock below zero, double bills, odd prices, counts that came out short, items sold without a recipe, missing days.", z.object(range), async (a, session) => {
    const { from, to } = await days(session, a, 400);
    return { from, to, problems: await doubts(session.branchId, from, to, session.can("money.view")) };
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
  change("stock_count", "Sets the stock that is on the shelf NOW, after a real count.", z.object({ lines: z.array(z.object({ ingredient: z.string(), qty: z.number().min(0), unit: z.string() })).min(1).max(40) }), async (a, session) => {
    const book = await ingredientBook(), stock = await loadStock(session.branchId);
    const rows = a.lines.map((l) => ({ l, ...book.line(l.ingredient, l.qty, l.unit) }));
    return { change: { kind: "stock_count", lines: rows.map((r) => ({ ingredientId: r.ing.id, qty: r.l.qty, unitId: r.unit.id })) }, title: "Stock count today", lines: rows.map((r) => `${r.ing.name}: ${round(stock.find((x) => x.id === r.ing.id)?.qty ?? 0)} → ${round(r.base)} ${book.code(r.ing.baseUnitId)}`) };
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
    return {
      change: { kind: "purchase", supplierId: m.hit?.id ?? null, supplierName: m.hit?.name ?? a.supplier, billDate: a.billDate, note: ["AI assistant", a.note].filter(Boolean).join(": "), lines: rows.map((r) => ({ ingredientId: r.ing.id, qty: r.l.qty, unitId: r.unit.id, totalRupees: r.l.totalRupees, batchNo: r.l.batchNo, expiry: r.l.expiry })) },
      title: `Bill from ${m.hit?.name ?? `${a.supplier} (new supplier)`}, ${a.billDate}`, lines: [...rows.map((r) => `${r.ing.name}: +${r.l.qty} ${r.unit.code}, ${money(Math.round(r.l.totalRupees * 100))}`), `Total ${money(total)}, added to what you owe this supplier`], warnings,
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
  change("remember", "Remembers a fact about the shop for later talks: an explanation the person gave, a rule, a date.", z.object({ fact: z.string().trim().min(3).max(300) }), async (a) => ({ change: { kind: "remember", fact: a.fact }, title: "Remember this", lines: [a.fact], local: true })),
  change("forget", "Forgets a remembered fact.", z.object({ memoryId: z.string() }), async (a, session) => {
    const m = (await memories(session.branchId)).find((x) => x.id === a.memoryId);
    if (!m) throw new Ask("No such remembered fact");
    return { change: { kind: "forget", memoryId: m.id }, title: "Forget this", lines: [m.fact], local: true };
  }),
];

const allowed = (session: Session) => TOOLS.filter((t) => t.needs.every((p) => session.can(p)));
export const toolSpecs = (session: Session): ToolSpec[] => allowed(session).map((t) => {
  const parameters = z.toJSONSchema(t.schema, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
  delete parameters.$schema;
  return { type: "function", function: { name: t.name, description: t.description, parameters } };
});

const MAX_RESULT = 14_000; // characters sent back to the AI: keeps every question cheap
export async function runTool(session: Session, name: string, json: string): Promise<{ text: string; card?: Card; data?: unknown; visual?: Visual }> {
  const t = allowed(session).find((x) => x.name === name); // the login's permissions decide, whatever the AI asks for
  if (!t) return { text: "Error: this login may not do that." };
  let raw: unknown;
  try { raw = JSON.parse(json || "{}"); } catch { return { text: "Error: the arguments were not valid JSON." }; }
  const args = t.schema.safeParse(raw);
  if (!args.success) return { text: `Error: ${args.error.issues.slice(0, 4).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}` };
  try {
    const got = await t.run(args.data as Record<string, unknown>, session);
    const out = got instanceof Shown ? got.data : got, visual = got instanceof Shown ? got.visual : undefined;
    const card = (out as { card?: Card } | null)?.card;
    const text = JSON.stringify(out);
    return { text: text.length > MAX_RESULT ? `${text.slice(0, MAX_RESULT)} …(cut: ask for a shorter period)` : text, card, data: card || name === "make_pdf" ? undefined : out, visual };
  } catch (e) {
    if (e instanceof Ask) return { text: `Error: ${e.message}` };
    console.error("[ai] tool", name, e);
    return { text: "Error: the software could not read that." };
  }
}
