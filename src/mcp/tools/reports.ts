import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { Data, Row } from "../data-access";
import { paging } from "../data-access";
import { addDays, branchInput, counted, money, pageInput, period, rangeInput, say, tool } from "../tool";

/** A sale in this app: every order that is not voided or held (same as the dashboard and the reports). */
export const LIVE = sql`o.status not in ('voided', 'held')`;
const n = (v: unknown) => Number(v ?? 0);

/** What `sales` means, so that the number is never mistaken for profit. */
const SALES_NOTE = "sales = total billed of all orders except voided and held ones, tax included, before refunds: the same number as the app's dashboard.";

async function totals(d: Data, where: SQL) {
  const t = (await d.one(sql`select count(*)::float8 as orders, coalesce(sum(o.total), 0)::float8 as sales, coalesce(sum(o.subtotal), 0)::float8 as items_total, coalesce(sum(o.tax_total), 0)::float8 as tax,
    coalesce(sum(o.discount_total), 0)::float8 as discounts, coalesce(sum(o.delivery_charge), 0)::float8 as delivery_charges, coalesce(sum(o.service_charge), 0)::float8 as service_charges
    from ${d.from("orders")} o where ${LIVE} and ${where}`))!;
  return { orders: n(t.orders), sales: n(t.sales), itemsTotal: n(t.items_total), tax: n(t.tax), discounts: n(t.discounts), delivery: n(t.delivery_charges), service: n(t.service_charges) };
}
/** Refunds of the orders of these days (same rule as the app's profit page). */
const refunded = async (d: Data, where: SQL) => n((await d.one(sql`select coalesce(sum(r.amount), 0)::float8 as n from ${d.from("refunds")} r join ${d.from("orders")} o on o.id = r.order_id where r.kind = 'refund' and ${where}`))?.n);
/** The till sends its orders every couple of hours: how fresh the numbers are. */
export const latestOrder = async (d: Data) => ((await d.one(sql`select ${d.time(sql`max(o.created_at)`)} as at from ${d.from("orders")} o`))?.at as string | null) ?? null;

const between = (d: Data, a: { branch?: string }, from: string, to: string) => sql`o.business_date between ${from}::date and ${to}::date and ${d.branchFilter(a.branch, sql`o.branch_id`)}`;

async function profit(d: Data, a: { branch?: string }, from: string, to: string) {
  const where = between(d, a, from, to), t = await totals(d, where), refunds = await refunded(d, where);
  const foodCost = n((await d.one(sql`select coalesce(sum(l.cost_snapshot::bigint * l.quantity), 0)::float8 as n from ${d.from("order_items")} l join ${d.from("orders")} o on o.id = l.order_id where not l.is_voided and ${LIVE} and ${where}`))?.n);
  const expenses = (await d.rows(sql`select e.category, sum(e.amount)::float8 as amount from ${d.from("expense_totals")} e where e.expense_date between ${from}::date and ${to}::date and ${d.branchFilter(a.branch, sql`e.branch_id`)} group by e.category order by 2 desc`)).map((e) => ({ category: String(e.category), amount: n(e.amount) }));
  const expenseTotal = expenses.reduce((x, e) => x + e.amount, 0), revenue = t.sales - t.tax - refunds; // tax collected is not income
  return { ...t, refunds, revenue, foodCost, grossProfit: revenue - foodCost, expenses, expenseTotal, net: revenue - foodCost - expenseTotal };
}

const overview = tool({
  name: "get_business_overview", title: "Business overview", needs: ["dashboard.view", "money.view"],
  description: "Key numbers for a period: sales, number of orders, average order, tax, discounts, refunds, cancelled orders, payment methods, order types and best sellers, with the same number of days before for comparison. Use it first for questions such as \"how was today\" or \"what were my sales this month\". Without dates it covers this month so far. For today give from = to = today's date.",
  input: z.strictObject({ ...rangeInput, ...branchInput }),
  async run(d, a) {
    const p = period(d, a), where = between(d, a, p.from, p.to), before = { from: addDays(p.from, -p.days), to: addDays(p.from, -1) };
    const t = await totals(d, where), prev = await totals(d, between(d, a, before.from, before.to)), refunds = await refunded(d, where);
    const [voided] = await d.rows(sql`select count(*)::float8 as orders, coalesce(sum(o.total), 0)::float8 as value from ${d.from("orders")} o where o.status = 'voided' and ${where}`);
    const methods = await d.rows(sql`select p.method, sum(p.amount)::float8 as amount from ${d.from("payments")} p join ${d.from("orders")} o on o.id = p.order_id where p.status <> 'refunded' and ${LIVE} and ${where} group by p.method order by 2 desc`);
    const types = await d.rows(sql`select o.type, count(*)::float8 as orders, sum(o.total)::float8 as sales from ${d.from("orders")} o where ${LIVE} and ${where} group by o.type order by 2 desc`);
    const top = await d.rows(sql`select l.name, sum(l.quantity)::float8 as quantity, sum(l.line_total)::float8 as revenue from ${d.from("order_items")} l join ${d.from("orders")} o on o.id = l.order_id where not l.is_voided and ${LIVE} and ${where} group by l.name order by 2 desc, 1 limit 8`);
    const pnl = d.may("expense_totals") ? await profit(d, a, p.from, p.to) : null;
    return {
      summary: `${p.from} to ${p.to}: sales ${say(d, t.sales)} from ${counted(t.orders, "order")}, average ${say(d, t.orders ? t.sales / t.orders : 0)}. The ${p.days === 1 ? "day" : `${p.days} days`} before: ${say(d, prev.sales)}.`,
      data: {
        period: { from: p.from, to: p.to }, today: d.today(), latest_order_at: await latestOrder(d), sales: money(t.sales), orders: t.orders, average_order: money(t.orders ? t.sales / t.orders : 0), tax: money(t.tax), discounts: money(t.discounts), delivery_charges: money(t.delivery), refunds: money(refunds),
        sales_without_tax_and_refunds: money(t.sales - t.tax - refunds), cancelled_orders: { count: n(voided.orders), value: money(voided.value) },
        previous_period: { ...before, sales: money(prev.sales), orders: prev.orders },
        payment_methods: methods.map((m) => ({ method: m.method, amount: money(m.amount) })), order_types: types.map((x) => ({ type: x.type, orders: x.orders, sales: money(x.sales) })),
        best_sellers: top.map((x) => ({ product: x.name, quantity: x.quantity, revenue: money(x.revenue) })),
        ...(pnl ? { profit: { food_cost: money(pnl.foodCost), expenses: money(pnl.expenseTotal), net_profit: money(pnl.net) } } : {}), note: SALES_NOTE,
      },
    };
  },
});

const GROUPS = ["day", "week", "month", "branch", "product", "category", "order_type", "payment_method", "cashier"] as const;
const salesReport = tool({
  name: "get_sales_report", title: "Sales report", needs: ["report.sales", "money.view"],
  description: "Sales for a period, grouped by day, week (from Monday), month, branch, product, category, order_type, payment_method or cashier. Returns one page of groups plus the totals of the WHOLE period. Use it for trends, comparisons and rankings. Without dates it covers this month so far. The cashier grouping needs the staff report permission.",
  input: z.strictObject({ ...rangeInput, ...branchInput, group_by: z.enum(GROUPS).default("day"), ...pageInput }),
  async run(d, a) {
    const p = period(d, a), where = between(d, a, p.from, p.to), t = await totals(d, where), O = d.from("orders");
    const orderGroups = (key: SQL, from: SQL, order: SQL) => sql`select ${key} as "group", count(*)::float8 as orders, sum(o.total)::float8 as sales, sum(o.discount_total)::float8 as discounts, sum(o.tax_total)::float8 as tax from ${from} where ${LIVE} and ${where} group by 1 order by ${order}`;
    const lines = (key: SQL) => sql`select ${key} as "group", sum(l.quantity)::float8 as quantity, sum(l.line_total)::float8 as revenue, sum(l.cost_snapshot::bigint * l.quantity)::float8 as food_cost
      from ${d.from("order_items")} l join ${O} o on o.id = l.order_id join ${d.from("product_names")} i on i.id = l.item_id join ${d.from("categories")} c on c.id = i.category_id where not l.is_voided and ${LIVE} and ${where} group by ${key === byProduct ? sql`i.id, i.name` : sql`c.id, c.name`} order by 3 desc, 1`;
    const byProduct = sql`i.name`;
    let q: SQL;
    switch (a.group_by) {
      case "day": q = orderGroups(sql`o.business_date::text`, sql`${O} o`, sql`1`); break;
      case "week": q = orderGroups(sql`date_trunc('week', o.business_date::timestamp)::date::text`, sql`${O} o`, sql`1`); break;
      case "month": q = orderGroups(sql`to_char(o.business_date, 'YYYY-MM')`, sql`${O} o`, sql`1`); break;
      case "branch": q = orderGroups(sql`b.name`, sql`${O} o join ${d.from("branches")} b on b.id = o.branch_id`, sql`3 desc, 1`); break;
      case "order_type": q = orderGroups(sql`o.type`, sql`${O} o`, sql`3 desc, 1`); break;
      case "cashier": d.from("shifts"); q = sql`select s.name as "group", count(*)::float8 as orders, sum(o.total)::float8 as sales, sum(o.discount_total)::float8 as discounts, sum(o.tax_total)::float8 as tax from ${O} o join ${d.from("people")} s on s.id = o.created_by where ${LIVE} and ${where} group by s.id, s.name order by 3 desc, 1`; break; // asking for "shifts" checks the staff report permission
      case "payment_method": q = sql`select p.method as "group", count(distinct o.id)::float8 as orders, sum(p.amount)::float8 as amount from ${d.from("payments")} p join ${O} o on o.id = p.order_id where p.status <> 'refunded' and ${LIVE} and ${where} group by 1 order by 3 desc, 1`; break;
      case "product": q = lines(byProduct); break;
      case "category": q = lines(sql`c.name`); break;
    }
    const total = n((await d.one(sql`select count(*)::float8 as n from (${q}) x`))?.n);
    const rows = await d.rows(sql`${q} limit ${a.page_size} offset ${(a.page - 1) * a.page_size}`);
    const shape = (r: Row) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, ["sales", "discounts", "tax", "amount", "revenue", "food_cost"].includes(k) ? money(v) : v]));
    const refunds = await refunded(d, where);
    return {
      summary: `${p.from} to ${p.to}: sales ${say(d, t.sales)} from ${counted(t.orders, "order")}, by ${a.group_by.replace("_", " ")} (${counted(total, "group")}).`,
      data: {
        period: { from: p.from, to: p.to }, latest_order_at: await latestOrder(d), group_by: a.group_by, totals: { sales: money(t.sales), orders: t.orders, average_order: money(t.orders ? t.sales / t.orders : 0), items_total: money(t.itemsTotal), discounts: money(t.discounts), tax: money(t.tax), refunds: money(refunds) },
        rows: rows.map(shape), paging: paging(total, a),
        note: SALES_NOTE + (a.group_by === "product" || a.group_by === "category" ? " Product revenue is the sum of the item lines: order discounts, tax and delivery are not in it." : a.group_by === "payment_method" ? " Amounts are payments received, so unpaid orders are missing." : ""),
      },
    };
  },
});

const profitReport = tool({
  name: "get_profit_report", title: "Profit report", needs: ["report.financial", "money.view"],
  description: "Profit and loss for a period: sales, minus tax, refunds, food cost (from recipes at the time of sale) and recorded expenses by category. Use it for \"did I make a profit\", margins and food cost percentage. Without dates it covers this month so far.",
  input: z.strictObject({ ...rangeInput, ...branchInput }),
  async run(d, a) {
    const p = period(d, a), r = await profit(d, a, p.from, p.to);
    return {
      summary: `${p.from} to ${p.to}: net profit ${say(d, r.net)} on revenue ${say(d, r.revenue)}.`,
      data: {
        period: { from: p.from, to: p.to }, latest_order_at: await latestOrder(d), orders: r.orders, sales: money(r.sales), tax: money(r.tax), refunds: money(r.refunds), revenue: money(r.revenue), food_cost: money(r.foodCost), food_cost_percent: r.revenue > 0 ? Math.round((r.foodCost / r.revenue) * 1000) / 10 : 0,
        gross_profit: money(r.grossProfit), expenses: r.expenses.map((e) => ({ category: e.category, amount: money(e.amount) })), expenses_total: money(r.expenseTotal), net_profit: money(r.net),
        note: "Only recorded expenses count. Food cost is missing for products without a recipe. Salaries count only when they were entered as an expense.",
      },
    };
  },
});
export const reportTools = [overview, salesReport, profitReport];
