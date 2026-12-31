import { sql } from "drizzle-orm";
import { z } from "zod";
import { counted, id, like, missing, money, pageInput, searchInput, tool } from "../tool";

const list = tool({
  name: "list_products", title: "List products", needs: ["menu.view"],
  description: "Menu products with category and base price, by name. Filter by part of the name, category, or whether they are on the menu. For what sells best use get_sales_report with group_by product.",
  input: z.strictObject({ ...searchInput, category: z.string().trim().min(1).max(100).optional().describe("Category name."), on_menu: z.boolean().optional(), ...pageInput }),
  async run(d, a) {
    const where = [sql`true`];
    if (a.search) where.push(sql`i.name ilike ${like(a.search)}`);
    if (a.category) where.push(sql`lower(c.name) = lower(${a.category})`);
    if (a.on_menu !== undefined) where.push(sql`i.is_active = ${a.on_menu}`);
    const { items, paging } = await d.page({
      select: sql`i.id, i.name, c.name as category, i.base_price::float8 as price, i.is_combo as is_deal, i.is_active as on_menu`,
      from: sql`${d.from("products")} i join ${d.from("categories")} c on c.id = i.category_id`, where, order: sql`i.name, i.id`,
    }, a);
    return { summary: `${counted(paging.total_count, "product")} found. Showing ${items.length}.`, data: { products: items.map((i) => ({ ...i, price: money(i.price) })), paging } };
  },
});

const get = tool({
  name: "get_product", title: "Product details", needs: ["menu.view"],
  description: "One menu product: description, sizes, price and availability in each branch, and the recipe when the person may see recipes. Needs the product id from list_products or search_records.",
  input: z.strictObject({ id }),
  async run(d, a) {
    const p = await d.one(sql`select i.id, i.name, c.name as category, i.description, i.base_price::float8 as price, i.is_combo as is_deal, i.is_active as on_menu from ${d.from("products")} i join ${d.from("categories")} c on c.id = i.category_id where i.id = ${a.id}::uuid`);
    if (!p) throw missing("product");
    const sizes = await d.rows(sql`select z.name, z.price_delta::float8 as extra_price, z.is_default from ${d.from("product_sizes")} z where z.item_id = ${a.id}::uuid order by z.price_delta, z.name`);
    const branches = await d.rows(sql`select b.name as branch, coalesce(x.price, ${Number(p.price)}::int)::float8 as price, coalesce(x.is_available, true) as available, x.sold_out_reason from ${d.from("branches")} b left join ${d.from("branch_prices")} x on x.branch_id = b.id and x.item_id = ${a.id}::uuid order by b.name`);
    const recipe = d.may("recipes") ? await d.rows(sql`select r.size, r.ingredient, r.quantity::float8 as quantity, r.unit from ${d.from("recipes")} r where r.item_id = ${a.id}::uuid order by r.size nulls first, r.ingredient`) : undefined;
    return {
      summary: `${p.name} (${p.category}), ${d.user.currency} ${money(p.price)}, ${p.on_menu ? "on the menu" : "not on the menu"}.`,
      data: { product: { ...p, price: money(p.price) }, sizes: sizes.map((z) => ({ ...z, extra_price: money(z.extra_price) })), branches: branches.map((b) => ({ ...b, price: money(b.price) })), ...(recipe ? { recipe } : {}) },
    };
  },
});
export const productTools = [list, get];
