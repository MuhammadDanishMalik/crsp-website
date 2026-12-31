import { sql } from "drizzle-orm";
import { z } from "zod";
import { branchInput, checkOrder, counted, id, like, missing, money, pageInput, period, rangeInput, say, searchInput, tool } from "../tool";
import { LIVE } from "./reports";

const list = tool({
  name: "list_staff", title: "List staff", needs: ["staff.view"],
  description: "Staff members with role, hire date and whether they are active, by name. Use it to find a person's id. For sales per cashier use get_sales_report with group_by cashier.",
  input: z.strictObject({ ...searchInput, ...branchInput, active: z.boolean().optional(), ...pageInput }),
  async run(d, a) {
    const where = [sql`true`];
    if (a.search) where.push(sql`p.name ilike ${like(a.search)}`);
    if (a.active !== undefined) where.push(sql`p.is_active = ${a.active}`);
    if (a.branch) where.push(sql`exists (select 1 from ${d.from("staff_branches")} x where x.staff_id = p.id and ${d.branchFilter(a.branch, sql`x.branch_id`)})`);
    const { items, paging } = await d.page({ select: sql`p.id, p.name, p.role, p.is_active as active, p.hire_date::text as hired`, from: sql`${d.from("staff")} p`, where, order: sql`p.name, p.id` }, a);
    return { summary: `${counted(paging.total_count, "staff member")} found. Showing ${items.length}.`, data: { staff: items, paging } };
  },
});

const get = tool({
  name: "get_staff_member", title: "Staff member details", needs: ["staff.view"],
  description: "One staff member: role, and for the period their attendance, sales taken and, when the person may see them, the salary. Without dates it covers this month so far. Needs the id from list_staff or search_records.",
  input: z.strictObject({ id, ...rangeInput }),
  async run(d, a) {
    const p = await d.one(sql`select p.id, p.name, p.role, p.is_active as active, p.hire_date::text as hired from ${d.from("staff")} p where p.id = ${a.id}::uuid`);
    if (!p) throw missing("staff member");
    const r = period(d, a);
    const salary = d.may("salaries") ? await d.one(sql`select s.salary_type as type, s.salary_amount::float8 as amount from ${d.from("salaries")} s where s.staff_id = ${a.id}::uuid`) : undefined;
    const days = d.may("attendance") ? await d.rows(sql`select t.status, count(*)::float8 as days, coalesce(sum(t.minutes_worked), 0)::float8 as minutes from ${d.from("attendance")} t where t.staff_id = ${a.id}::uuid and t.work_date between ${r.from}::date and ${r.to}::date group by t.status order by t.status`) : undefined;
    const sales = d.may("shifts") && d.may("orders") ? await d.one(sql`select count(*)::float8 as orders, coalesce(sum(o.total), 0)::float8 as sales from ${d.from("orders")} o where o.created_by = ${a.id}::uuid and ${LIVE} and o.business_date between ${r.from}::date and ${r.to}::date`) : undefined;
    return {
      summary: `${p.name}, ${p.role}${p.active ? "" : " (not active)"}.`,
      data: { staff_member: p, period: { from: r.from, to: r.to }, ...(salary ? { salary: { type: salary.type, amount: money(salary.amount) } } : {}), ...(days ? { attendance: days } : {}), ...(sales ? { orders_taken: { orders: sales.orders, sales: money(sales.sales) } } : {}) },
    };
  },
});

const shifts = tool({
  name: "list_shifts", title: "List cashier shifts", needs: ["report.staff"],
  description: "Cash drawer shifts, newest first: who, opening and closing time, starting cash, expected and counted cash, and the difference (minus = cash missing). Returns the total difference of ALL matching shifts. Use it for cash shortages.",
  input: z.strictObject({ ...rangeInput, ...branchInput, status: z.enum(["open", "closed"]).optional(), only_with_difference: z.boolean().default(false), ...pageInput }),
  async run(d, a) {
    checkOrder(a.from, a.to);
    const where = [d.branchFilter(a.branch, sql`h.branch_id`)];
    if (a.from) where.push(sql`${d.day(sql`h.opened_at`)} >= ${a.from}::date`);
    if (a.to) where.push(sql`${d.day(sql`h.opened_at`)} <= ${a.to}::date`);
    if (a.status) where.push(sql`h.status = ${a.status}`);
    if (a.only_with_difference) where.push(sql`coalesce(h.over_short, 0) <> 0`);
    const H = d.from("shifts");
    const { items, paging } = await d.page({
      select: sql`h.id, b.name as branch, s.name as cashier, h.status, ${d.time(sql`h.opened_at`)} as opened, ${d.time(sql`h.closed_at`)} as closed, h.opening_float::float8 as starting_cash, h.expected_cash::float8 as expected_cash, h.counted_cash::float8 as counted_cash, h.over_short::float8 as difference,
        (select coalesce(sum(c.amount), 0)::float8 from ${d.from("cash_moves")} c where c.shift_id = h.id and c.type in ('cash_out', 'drop')) as cash_taken_out`,
      from: sql`${H} h join ${d.from("branches")} b on b.id = h.branch_id left join ${d.from("people")} s on s.id = h.staff_id`, where, order: sql`h.opened_at desc, h.id`,
    }, a);
    const diff = (await d.one(sql`select coalesce(sum(h.over_short), 0)::float8 as n from ${H} h where ${sql.join(where, sql` and `)}`))!.n;
    const cash = ["starting_cash", "expected_cash", "counted_cash", "difference", "cash_taken_out"];
    return { summary: `${counted(paging.total_count, "shift")} found, total difference ${say(d, diff)}.`, data: { total_difference: money(diff), shifts: items.map((h) => Object.fromEntries(Object.entries(h).map(([k, v]) => [k, cash.includes(k) ? money(v) : v]))), paging } };
  },
});
export const staffTools = [list, get, shifts];
