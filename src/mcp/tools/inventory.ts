import { sql } from "drizzle-orm";
import { z } from "zod";
import { branchInput, counted, id, like, missing, money, pageInput, say, searchInput, tool } from "../tool";

const list = tool({
  name: "list_inventory", title: "List stock", needs: ["inventory.view"],
  description: "Stock items (ingredients) with quantity in stock, reorder level, average cost and value, by name. Set low_only for items at or under their reorder level. Returns the value of ALL matching stock. Quantities are the current ones, not of a past day.",
  input: z.strictObject({ ...searchInput, ...branchInput, low_only: z.boolean().default(false), ...pageInput }),
  async run(d, a) {
    const from = sql`${d.from("ingredients")} i join ${d.from("stock")} k on k.ingredient_id = i.id join ${d.from("branches")} b on b.id = k.branch_id`, where = [sql`i.is_active`, d.branchFilter(a.branch, sql`k.branch_id`)];
    if (a.search) where.push(sql`i.name ilike ${like(a.search)}`);
    if (a.low_only) where.push(sql`k.quantity <= k.reorder_level`);
    const { items, paging } = await d.page({
      select: sql`i.id, i.name, b.name as branch, k.quantity::float8 as in_stock, i.unit, k.reorder_level::float8 as reorder_level, k.quantity <= k.reorder_level as low, i.avg_cost::float8 as average_cost, round(k.quantity * i.avg_cost)::float8 as value`, from, where, order: sql`i.name, b.name, i.id`,
    }, a);
    const value = (await d.one(sql`select coalesce(sum(round(k.quantity * i.avg_cost)), 0)::float8 as n from ${from} where ${sql.join(where, sql` and `)}`))!.n;
    return { summary: `${counted(paging.total_count, "stock item")} found, worth ${say(d, value)}. Showing ${items.length}.`, data: { total_value: money(value), items: items.map((i) => ({ ...i, average_cost: money(i.average_cost), value: money(i.value) })), paging } };
  },
});

const get = tool({
  name: "get_inventory_item", title: "Stock item details", needs: ["inventory.view"],
  description: "One stock item: quantity in each branch, how much was used in the last 14 days, batches with expiry dates and the 20 newest stock movements. Needs the id from list_inventory or search_records.",
  input: z.strictObject({ id }),
  async run(d, a) {
    const i = await d.one(sql`select i.id, i.name, i.unit, i.avg_cost::float8 as average_cost, i.is_imported as imported, i.is_active as active from ${d.from("ingredients")} i where i.id = ${a.id}::uuid`);
    if (!i) throw missing("stock item");
    const stock = await d.rows(sql`select b.name as branch, k.quantity::float8 as in_stock, k.reorder_level::float8 as reorder_level from ${d.from("stock")} k join ${d.from("branches")} b on b.id = k.branch_id where k.ingredient_id = ${a.id}::uuid order by b.name`);
    const used = (await d.one(sql`select coalesce(-sum(m.quantity), 0)::float8 as n from ${d.from("stock_moves")} m where m.ingredient_id = ${a.id}::uuid and m.type = 'sale' and m.created_at >= now() - interval '14 days'`))!.n;
    const batches = await d.rows(sql`select b.name as branch, x.batch_no, x.expiry_date::text as expires, x.quantity_remaining::float8 as remaining from ${d.from("stock_batches")} x join ${d.from("branches")} b on b.id = x.branch_id where x.ingredient_id = ${a.id}::uuid and x.quantity_remaining > 0 order by x.expiry_date nulls last limit 20`);
    const moves = await d.rows(sql`select ${d.time(sql`m.created_at`)} as at, b.name as branch, m.type, m.quantity::float8 as quantity, m.reason, s.name as by from ${d.from("stock_moves")} m join ${d.from("branches")} b on b.id = m.branch_id left join ${d.from("people")} s on s.id = m.created_by where m.ingredient_id = ${a.id}::uuid order by m.created_at desc, m.id limit 20`);
    return { summary: `${i.name}: ${stock.map((s) => `${s.in_stock} ${i.unit} in ${s.branch}`).join(", ") || "no stock recorded"}.`, data: { item: { ...i, average_cost: money(i.average_cost) }, stock, used_by_sales_last_14_days: used, batches, newest_movements: moves } };
  },
});
export const inventoryTools = [list, get];
