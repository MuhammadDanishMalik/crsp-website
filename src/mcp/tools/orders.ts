import { sql } from "drizzle-orm";
import { z } from "zod";
import { branchInput, checkOrder, counted, id, money, missing, pageInput, rangeInput, say, tool } from "../tool";
import { latestOrder, LIVE } from "./reports";

const TYPES = ["dine_in", "takeaway", "delivery", "drive_thru", "online"] as const;
const STATUSES = ["open", "held", "sent", "preparing", "ready", "served", "completed", "voided", "refunded"] as const;

const list = tool({
  name: "list_orders", title: "List orders", needs: ["money.view"],
  description: "Orders, newest first, with filters for business days, status, type, branch, customer and order number. Returns one page plus the count and total value of ALL matching orders. Use it to look at single orders; for sales totals use get_sales_report. order_no starts again every day, so use the id to open an order.",
  input: z.strictObject({
    ...rangeInput, ...branchInput, status: z.enum(STATUSES).optional().describe("voided = cancelled, held = put aside and not a sale."), type: z.enum(TYPES).optional(),
    customer_id: id.optional().describe("From list_customers."), order_no: z.string().trim().min(1).max(30).optional(), ...pageInput,
  }),
  async run(d, a) {
    checkOrder(a.from, a.to);
    const where = [d.branchFilter(a.branch, sql`o.branch_id`)];
    if (a.from) where.push(sql`o.business_date >= ${a.from}::date`);
    if (a.to) where.push(sql`o.business_date <= ${a.to}::date`);
    if (a.status) where.push(sql`o.status = ${a.status}`);
    if (a.type) where.push(sql`o.type = ${a.type}`);
    if (a.customer_id) where.push(sql`o.customer_id = ${a.customer_id}::uuid`);
    if (a.order_no) where.push(sql`o.order_no = ${a.order_no}`);
    const O = d.from("orders");
    const { items, paging } = await d.page({
      select: sql`o.id, o.order_no, o.business_date::text as day, ${d.time(sql`o.created_at`)} as at, o.type, o.status, b.name as branch, o.customer_name, s.name as cashier, o.discount_total::float8 as discount, o.tax_total::float8 as tax, o.total::float8 as total`,
      from: sql`${O} o join ${d.from("branches")} b on b.id = o.branch_id left join ${d.from("people")} s on s.id = o.created_by`, where, order: sql`o.created_at desc, o.id`,
    }, a);
    const sum = (await d.one(sql`select coalesce(sum(o.total) filter (where ${LIVE}), 0)::float8 as n from ${O} o where ${sql.join(where, sql` and `)}`))!.n;
    return {
      summary: `${counted(paging.total_count, "order")} found, worth ${say(d, sum)} without cancelled and held ones. Showing ${items.length}.`,
      data: { latest_order_at: await latestOrder(d), total_value_without_cancelled_and_held: money(sum), orders: items.map((o) => ({ ...o, discount: money(o.discount), tax: money(o.tax), total: money(o.total) })), paging },
    };
  },
});

const get = tool({
  name: "get_order", title: "Order details", needs: ["money.view"],
  description: "One order in full: items with extras, amounts, payments, refunds, who took it, who cancelled it and why, and its delivery. Needs the order id from list_orders or search_records.",
  input: z.strictObject({ id }),
  async run(d, a) {
    const o = await d.one(sql`select o.id, o.order_no, o.business_date::text as day, ${d.time(sql`o.created_at`)} as at, ${d.time(sql`o.completed_at`)} as completed_at, o.type, o.status, b.name as branch, o.table_no, o.customer_id, o.customer_name, s.name as cashier, v.name as cancelled_by, o.void_reason as cancel_reason,
      o.subtotal::float8 as subtotal, o.discount_total::float8 as discount, o.service_charge::float8 as service_charge, o.delivery_charge::float8 as delivery_charge, o.tax_total::float8 as tax, o.total::float8 as total, o.amount_paid::float8 as amount_paid
      from ${d.from("orders")} o join ${d.from("branches")} b on b.id = o.branch_id left join ${d.from("people")} s on s.id = o.created_by left join ${d.from("people")} v on v.id = o.voided_by where o.id = ${a.id}::uuid`);
    if (!o) throw missing("order");
    const items = await d.rows(sql`select l.id, l.name as product, l.size_name as size, l.quantity::float8 as quantity, l.unit_price::float8 as unit_price, l.line_total::float8 as line_total, l.is_voided as cancelled from ${d.from("order_items")} l where l.order_id = ${a.id}::uuid order by l.name, l.id`);
    const extras = await d.rows(sql`select x.order_item_id as line, x.name, x.price_delta::float8 as price, x.is_removal as removed from ${d.from("order_extras")} x join ${d.from("order_items")} l on l.id = x.order_item_id where l.order_id = ${a.id}::uuid order by x.name`);
    const payments = await d.rows(sql`select p.method, p.status, p.amount::float8 as amount, ${d.time(sql`p.created_at`)} as at from ${d.from("payments")} p where p.order_id = ${a.id}::uuid order by p.created_at`);
    const refunds = await d.rows(sql`select r.kind, r.method, r.amount::float8 as amount, r.reason, q.name as asked_by, k.name as approved_by, ${d.time(sql`r.created_at`)} as at from ${d.from("refunds")} r left join ${d.from("people")} q on q.id = r.requested_by left join ${d.from("people")} k on k.id = r.approved_by where r.order_id = ${a.id}::uuid order by r.created_at`);
    const delivery = d.may("deliveries") ? await d.one(sql`select v.status, v.zone, s.name as rider, ${d.time(sql`v.delivered_at`)} as delivered_at from ${d.from("deliveries")} v left join ${d.from("people")} s on s.id = v.rider_id where v.order_id = ${a.id}::uuid`) : undefined;
    const cash = ["subtotal", "discount", "service_charge", "delivery_charge", "tax", "total", "amount_paid"];
    return {
      summary: `Order ${o.order_no} of ${o.day}: ${o.status}, ${say(d, o.total)}, ${counted(items.length, "line")}.`,
      data: {
        order: Object.fromEntries(Object.entries(o).map(([k, v]) => [k, cash.includes(k) ? money(v) : v])),
        items: items.map(({ id: line, ...i }) => ({ ...i, unit_price: money(i.unit_price), line_total: money(i.line_total), extras: extras.filter((x) => x.line === line).map((x) => ({ name: x.name, price: money(x.price), removed: x.removed })) })),
        payments: payments.map((p) => ({ ...p, amount: money(p.amount) })), refunds: refunds.map((r) => ({ ...r, amount: money(r.amount) })), delivery: delivery ?? null,
      },
    };
  },
});
export const orderTools = [list, get];
