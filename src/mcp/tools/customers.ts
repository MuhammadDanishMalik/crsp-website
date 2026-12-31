import { sql } from "drizzle-orm";
import { z } from "zod";
import { counted, id, like, missing, money, pageInput, say, searchInput, tool } from "../tool";
import { LIVE } from "./reports";

const list = tool({
  name: "list_customers", title: "List customers", needs: ["money.view", "customer.view"],
  description: "Customers with number of orders, total spent, last order day, loyalty points and account balance. Sort by spent (default), orders, last_order, name or newest. Use it for best customers, customers who stopped coming, or to find a customer's id. Phone numbers are shortened to the last 3 digits.",
  input: z.strictObject({ ...searchInput, sort: z.enum(["spent", "orders", "last_order", "name", "newest"]).default("spent"), ...pageInput }),
  async run(d, a) {
    const order = { spent: sql`coalesce(t.spent, 0) desc, c.name, c.id`, orders: sql`coalesce(t.orders, 0) desc, c.name, c.id`, last_order: sql`t.last desc nulls last, c.id`, name: sql`c.name nulls last, c.id`, newest: sql`c.created_at desc, c.id` }[a.sort];
    const { items, paging } = await d.page({
      select: sql`c.id, c.name, c.phone_end, coalesce(t.orders, 0)::float8 as orders, coalesce(t.spent, 0)::float8 as spent, t.last::text as last_order_day, c.loyalty_points::float8 as loyalty_points, c.account_balance::float8 as account_balance, c.is_corporate as corporate`,
      from: sql`${d.from("customers")} c left join (select o.customer_id, count(*) as orders, sum(o.total) as spent, max(o.business_date) as last from ${d.from("orders")} o where ${LIVE} group by o.customer_id) t on t.customer_id = c.id`,
      where: a.search ? [sql`c.name ilike ${like(a.search)}`] : [], order,
    }, a);
    return { summary: `${counted(paging.total_count, "customer")} found. Showing ${items.length}, sorted by ${a.sort.replace("_", " ")}.`, data: { customers: items.map((c) => ({ ...c, spent: money(c.spent), account_balance: money(c.account_balance) })), paging } };
  },
});

const get = tool({
  name: "get_customer", title: "Customer details", needs: ["money.view", "customer.view"],
  description: "One customer: totals, first and last order, favourite products and the 10 newest orders. Needs the customer id from list_customers or search_records.",
  input: z.strictObject({ id }),
  async run(d, a) {
    const c = await d.one(sql`select c.id, c.name, c.phone_end, c.loyalty_points::float8 as loyalty_points, c.account_balance::float8 as account_balance, c.is_corporate as corporate, ${d.time(sql`c.created_at`)} as since from ${d.from("customers")} c where c.id = ${a.id}::uuid`);
    if (!c) throw missing("customer");
    const mine = sql`o.customer_id = ${a.id}::uuid`;
    const t = (await d.one(sql`select count(*)::float8 as orders, coalesce(sum(o.total), 0)::float8 as spent, min(o.business_date)::text as first, max(o.business_date)::text as last from ${d.from("orders")} o where ${LIVE} and ${mine}`))!;
    const favourites = await d.rows(sql`select l.name as product, sum(l.quantity)::float8 as quantity from ${d.from("order_items")} l join ${d.from("orders")} o on o.id = l.order_id where not l.is_voided and ${LIVE} and ${mine} group by l.name order by 2 desc, 1 limit 5`);
    const newest = await d.rows(sql`select o.id, o.order_no, o.business_date::text as day, o.type, o.status, o.total::float8 as total from ${d.from("orders")} o where ${mine} order by o.created_at desc limit 10`);
    return {
      summary: `${c.name ?? "Customer without a name"}: ${counted(Number(t.orders), "order")}, ${say(d, t.spent)} spent.`,
      data: { customer: { ...c, account_balance: money(c.account_balance), orders: t.orders, spent: money(t.spent), first_order_day: t.first, last_order_day: t.last }, favourite_products: favourites, newest_orders: newest.map((o) => ({ ...o, total: money(o.total) })) },
    };
  },
});
export const customerTools = [list, get];
