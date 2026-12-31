import { sql } from "drizzle-orm";
import { z } from "zod";
import { branchInput, checkOrder, counted, money, pageInput, rangeInput, say, tool } from "../tool";

const expenses = tool({
  name: "list_expenses", title: "List expenses", needs: ["money.view", "expense.create"],
  description: "Recorded expenses, newest first, with filters for days, category and branch. Returns the total and the total per category of ALL matching expenses. Use it for \"what did I spend on gas\".",
  input: z.strictObject({ ...rangeInput, ...branchInput, category: z.string().trim().min(1).max(100).optional().describe("Category name."), ...pageInput }),
  async run(d, a) {
    checkOrder(a.from, a.to);
    const E = d.from("expenses"), where = [d.branchFilter(a.branch, sql`e.branch_id`)];
    if (a.from) where.push(sql`e.expense_date >= ${a.from}::date`);
    if (a.to) where.push(sql`e.expense_date <= ${a.to}::date`);
    if (a.category) where.push(sql`lower(e.category) = lower(${a.category})`);
    const { items, paging } = await d.page({ select: sql`e.id, e.expense_date::text as day, e.category, e.amount::float8 as amount, e.payment_source as paid_from, e.description, b.name as branch, s.name as entered_by`, from: sql`${E} e join ${d.from("branches")} b on b.id = e.branch_id left join ${d.from("people")} s on s.id = e.created_by`, where, order: sql`e.expense_date desc, e.id` }, a);
    const groups = await d.rows(sql`select e.category, count(*)::float8 as count, sum(e.amount)::float8 as amount from ${E} e where ${sql.join(where, sql` and `)} group by e.category order by 3 desc, 1`);
    const total = groups.reduce((x, r) => x + Number(r.amount), 0);
    return { summary: `${counted(paging.total_count, "expense")} found, ${say(d, total)} in total.`, data: { total: money(total), by_category: groups.map((r) => ({ ...r, amount: money(r.amount) })), expenses: items.map((e) => ({ ...e, amount: money(e.amount) })), paging } };
  },
});

const deliveries = tool({
  name: "list_deliveries", title: "List deliveries", needs: ["money.view", "delivery.assign"],
  description: "Deliveries, newest first: rider, zone, status, minutes from assignment to delivery, and cash collected. Returns the count per status of ALL matching deliveries. Customer addresses are not included.",
  input: z.strictObject({ ...rangeInput, ...branchInput, status: z.enum(["unassigned", "assigned", "picked", "delivered", "failed", "cancelled"]).optional(), ...pageInput }),
  async run(d, a) {
    checkOrder(a.from, a.to);
    const from = sql`${d.from("deliveries")} v join ${d.from("orders")} o on o.id = v.order_id`, where = [d.branchFilter(a.branch, sql`v.branch_id`)];
    if (a.from) where.push(sql`o.business_date >= ${a.from}::date`);
    if (a.to) where.push(sql`o.business_date <= ${a.to}::date`);
    if (a.status) where.push(sql`v.status = ${a.status}`);
    const { items, paging } = await d.page({ select: sql`v.id, o.id as order_id, o.order_no, o.business_date::text as day, b.name as branch, s.name as rider, v.zone, v.status, round(extract(epoch from v.delivered_at - v.assigned_at) / 60)::float8 as minutes, v.cash_to_collect::float8 as cash_to_collect, v.cash_collected::float8 as cash_collected, v.failure_reason`, from: sql`${from} join ${d.from("branches")} b on b.id = v.branch_id left join ${d.from("people")} s on s.id = v.rider_id`, where, order: sql`o.created_at desc, v.id` }, a);
    const groups = await d.rows(sql`select v.status, count(*)::float8 as count from ${from} where ${sql.join(where, sql` and `)} group by v.status order by 2 desc`);
    return { summary: `${counted(paging.total_count, "delivery", "deliveries")} found. Showing ${items.length}.`, data: { by_status: groups, deliveries: items.map((v) => ({ ...v, cash_to_collect: money(v.cash_to_collect), cash_collected: money(v.cash_collected) })), paging } };
  },
});

const activity = tool({
  name: "get_recent_activity", title: "Recent activity", needs: ["audit.view"],
  description: "The app's activity log, newest first: what was done (for example order.void or menu.price), by whom, who approved it and when. Use it for \"who cancelled orders today\" or \"what changed this week\". The changed values themselves are not included.",
  input: z.strictObject({ ...rangeInput, action: z.string().trim().min(1).max(60).regex(/^[\w.]+$/).optional().describe("Start of the action name, for example order or order.void."), ...pageInput }),
  async run(d, a) {
    checkOrder(a.from, a.to);
    const where = [sql`true`];
    if (a.from) where.push(sql`${d.day(sql`x.created_at`)} >= ${a.from}::date`);
    if (a.to) where.push(sql`${d.day(sql`x.created_at`)} <= ${a.to}::date`);
    if (a.action) where.push(sql`starts_with(x.action, ${a.action})`);
    const { items, paging } = await d.page({ select: sql`${d.time(sql`x.created_at`)} as at, x.action, x.entity, s.name as by, k.name as approved_by, b.name as branch`, from: sql`${d.from("activity")} x left join ${d.from("people")} s on s.id = x.actor_id left join ${d.from("people")} k on k.id = x.approver_id left join ${d.from("branches")} b on b.id = x.branch_id`, where, order: sql`x.created_at desc, x.id` }, a);
    return { summary: `${counted(paging.total_count, "entry", "entries")} found. Showing ${items.length}.`, data: { activity: items, paging } };
  },
});
export const operationTools = [expenses, deliveries, activity];
