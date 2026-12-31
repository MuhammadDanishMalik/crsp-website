import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { mcpConfig } from "../config";
import type { Data, ViewName } from "../data-access";
import { like, tool } from "../tool";

const DATA: { type: string; views: ViewName[]; tools: string[]; about: string }[] = [
  { type: "sales", views: ["orders", "order_items"], tools: ["get_business_overview", "get_sales_report"], about: "Sales totals and reports by day, week, month, branch, product, category, order type, payment method or cashier." },
  { type: "profit", views: ["expense_totals", "orders"], tools: ["get_profit_report"], about: "Sales minus tax, refunds, food cost and expenses." },
  { type: "orders", views: ["orders"], tools: ["list_orders", "get_order"], about: "Every order with its items, payments and refunds." },
  { type: "customers", views: ["customers"], tools: ["list_customers", "get_customer"], about: "Customers, what they spent, points and balances." },
  { type: "products", views: ["products"], tools: ["list_products", "get_product"], about: "The menu: products, categories, sizes, prices per branch, recipes." },
  { type: "staff", views: ["staff"], tools: ["list_staff", "get_staff_member"], about: "Staff, roles, attendance and salaries (salaries only with that permission)." },
  { type: "inventory", views: ["ingredients", "stock"], tools: ["list_inventory", "get_inventory_item"], about: "Ingredients in stock, reorder levels, batches and movements." },
  { type: "suppliers", views: ["suppliers"], tools: ["list_suppliers", "get_supplier"], about: "Suppliers and what is owed to them." },
  { type: "purchases", views: ["purchases"], tools: ["list_purchases", "get_purchase"], about: "Purchase orders and bills." },
  { type: "expenses", views: ["expenses"], tools: ["list_expenses"], about: "Recorded expenses by category." },
  { type: "shifts", views: ["shifts"], tools: ["list_shifts"], about: "Cashier shifts and cash differences." },
  { type: "deliveries", views: ["deliveries"], tools: ["list_deliveries"], about: "Deliveries, riders and times." },
  { type: "activity", views: ["activity"], tools: ["get_recent_activity"], about: "Who did what and when." },
];

const types = tool({
  name: "list_data_types", title: "What data is available", needs: [],
  description: "What this person can ask about: each type of data with a description and the tools that read it, the branches they may see, and today's business date. Use it when unsure which tool fits.",
  input: z.strictObject({}),
  async run(d) {
    const list = DATA.filter((x) => x.views.every((v) => d.may(v))).map(({ type, tools, about }) => ({ type, about, tools: tools.filter((t) => mcpConfig.tools.includes(t)) })).filter((x) => x.tools.length);
    return { summary: `${d.user.tenantName}: ${list.map((x) => x.type).join(", ") || "nothing"}.`, data: { business: d.user.tenantName, today: d.today(), branches: d.user.branches.map((b) => b.name), data_types: list } };
  },
});

type Kind = "orders" | "customers" | "products" | "staff" | "suppliers" | "inventory";
const SEARCH: Record<Kind, { views: ViewName[]; q: (d: Data, text: string) => { select: SQL; from: SQL; where: SQL; order: SQL } }> = {
  orders: { views: ["orders"], q: (d, t) => ({ select: sql`o.id, o.order_no || ' · ' || o.business_date::text || coalesce(' · ' || o.customer_name, '') as name, o.status as detail`, from: sql`${d.from("orders")} o`, where: sql`(o.order_no ilike ${like(t)} or o.customer_name ilike ${like(t)})`, order: sql`o.created_at desc, o.id` }) },
  customers: { views: ["customers"], q: (d, t) => ({ select: sql`c.id, c.name, 'phone ends in ' || c.phone_end as detail`, from: sql`${d.from("customers")} c`, where: sql`c.name ilike ${like(t)}`, order: sql`c.name, c.id` }) },
  products: { views: ["products"], q: (d, t) => ({ select: sql`i.id, i.name, c.name as detail`, from: sql`${d.from("products")} i join ${d.from("categories")} c on c.id = i.category_id`, where: sql`(i.name ilike ${like(t)} or c.name ilike ${like(t)})`, order: sql`i.name, i.id` }) },
  staff: { views: ["staff"], q: (d, t) => ({ select: sql`p.id, p.name, p.role as detail`, from: sql`${d.from("staff")} p`, where: sql`p.name ilike ${like(t)}`, order: sql`p.name, p.id` }) },
  suppliers: { views: ["suppliers"], q: (d, t) => ({ select: sql`p.id, p.name, case when p.is_active then 'active' else 'not active' end as detail`, from: sql`${d.from("suppliers")} p`, where: sql`p.name ilike ${like(t)}`, order: sql`p.name, p.id` }) },
  inventory: { views: ["ingredients"], q: (d, t) => ({ select: sql`i.id, i.name, i.unit as detail`, from: sql`${d.from("ingredients")} i`, where: sql`i.name ilike ${like(t)}`, order: sql`i.name, i.id` }) },
};
const KINDS = Object.keys(SEARCH) as Kind[];

const search = tool({
  name: "search_records", title: "Search", needs: [],
  description: "Finds orders, customers, products, staff, suppliers and stock items by part of a name (orders also by order number). Returns ids to use with the get_ tools, and for each type how many matched in total. Use it when you have a name but no id. With one type you can page through all matches.",
  input: z.strictObject({ query: z.string().trim().min(2).max(100), types: z.array(z.enum(KINDS as [Kind, ...Kind[]])).min(1).max(KINDS.length).optional().describe("Leave out to search everything."), page: z.number().int().min(1).max(10_000).default(1), page_size: z.number().int().min(1).max(mcpConfig.limits.pageMax).default(10).describe("Rows per type (default 10).") }),
  async run(d, a) {
    const kinds = [...new Set(a.types ?? KINDS)].filter((k) => SEARCH[k].views.every((v) => d.may(v)));
    const results: Record<string, unknown> = {};
    let total = 0;
    for (const k of kinds) {
      const { where, ...q } = SEARCH[k].q(d, a.query), r = await d.page({ ...q, where: [where] }, a);
      total += r.paging.total_count;
      if (r.paging.total_count) results[k] = r;
    }
    return { summary: total ? `${total} matches: ${Object.entries(results).map(([k, r]) => `${k} ${(r as { paging: { total_count: number } }).paging.total_count}`).join(", ")}.` : "Nothing found.", data: { searched: kinds, total_count: total, results } };
  },
});
export const generalTools = [types, search];
