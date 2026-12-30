import "server-only";
import { sql, type SQL } from "drizzle-orm";
import type { Session } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { INGREDIENTS } from "@/lib/db/menu-data";

/**
 * How much of the shop's own data is in, and what to ask for next. Worked out from the records without any AI call.
 * The prices and recipes the software was installed with are examples: they count as missing until somebody gives the shop's own.
 */
export type Sheet = "stock" | "prices" | "recipes";
export type Part = { key: string; label: string; done: number; total: number; missing: string[]; why: string; question: string; sheet?: Sheet };
type Row = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);
const starter = new Map(INGREDIENTS.map(([name, , paisa]) => [name.toLowerCase(), paisa]));
/** Still exactly the example price, and never bought on a bill. */
export const examplePrice = (name: string, avgCost: number, bought: boolean) => !bought && (avgCost <= 0 || starter.get(name.toLowerCase()) === avgCost);

export async function missingData(session: Session): Promise<{ percent: number; parts: Part[] }> {
  const db = await getDb(), b = session.branchId;
  const rows = async (yes: boolean, q: SQL) => (yes ? ((await db.execute(q)).rows as Row[]) : []);
  const stock = session.can("inventory.view"), money = session.can("money.view");
  const bills = money && session.can("purchasing.manage"), costs = money && session.can("expense.create"), pay = money && session.can("staff.salary_view");
  const live = sql`o.branch_id = ${b} and o.status not in ('voided', 'held')`;
  const [ings, items, weeks, months, staff] = await Promise.all([
    // most used first: that is what is worth asking about first
    rows(stock, sql`select i.name, i.avg_cost as cost, u.code as unit, coalesce(k.quantity, 0) as q, coalesce(m.told, 0) as told, coalesce(m.bought, 0) as bought, coalesce(m.used, 0) * i.avg_cost as worth, exists (select 1 from audit_logs a where a.action = 'inventory.cost' and position(i.id::text in a.entity_id) > 0) as said
      from ingredients i join units u on u.id = i.base_unit_id left join ingredient_stock k on k.ingredient_id = i.id and k.branch_id = ${b}
      left join (select ingredient_id, count(*) filter (where type in ('purchase', 'count', 'adjustment')) as told, count(*) filter (where type = 'purchase' and unit_cost > 0) as bought, -sum(quantity) filter (where type = 'sale') as used from stock_movements where branch_id = ${b} group by 1) m on m.ingredient_id = i.id
      where i.is_active and (m.ingredient_id is not null or exists (select 1 from recipes r where r.ingredient_id = i.id)) order by worth desc, i.name`),
    rows(stock && session.can("inventory.recipes"), sql`select i.name, exists (select 1 from recipes r where r.item_id = i.id) as has, exists (select 1 from audit_logs a where a.entity = 'menu_item' and a.entity_id = i.id::text and a.action = 'inventory.recipe.save') as checked, coalesce(x.q, 0) as sold
      from menu_items i left join (select l.item_id, sum(l.quantity) as q from order_items l join orders o on o.id = l.order_id where ${live} and o.business_date > current_date - 30 and not l.is_voided group by 1) x on x.item_id = i.id where i.is_active order by sold desc, i.name`),
    rows(bills, sql`select o.w::date::text as w, exists (select 1 from purchase_orders h where h.branch_id = ${b} and h.status <> 'cancelled' and date_trunc('week', (h.created_at at time zone 'Asia/Karachi')) = o.w) as ok from (select distinct date_trunc('week', o.business_date::timestamp) as w from orders o where ${live}) o order by 1`),
    rows(costs, sql`select o.w::date::text as w, exists (select 1 from expenses e where e.branch_id = ${b} and date_trunc('month', e.expense_date::timestamp) = o.w) as ok from (select distinct date_trunc('month', o.business_date::timestamp) as w from orders o where ${live}) o order by 1`),
    rows(pay, sql`select p.full_name as name, p.salary_amount > 0 as ok from staff p where p.is_active and exists (select 1 from staff_branches x where x.staff_id = p.id and x.branch_id = ${b}) order by 1`),
  ]);
  const parts: Part[] = [];
  const add = (key: string, label: string, all: Row[], ok: (r: Row) => boolean, name: (r: Row) => string, why: string, ask: (first: string[]) => string, sheet?: Sheet) => {
    if (!all.length) return;
    const left = all.filter((r) => !ok(r)).map(name);
    parts.push({ key, label, done: all.length - left.length, total: all.length, missing: left, why, question: left.length ? ask(left) : "", sheet });
  };
  const nm = (r: Row) => String(r.name), three = (x: string[]) => x.slice(0, 3).join(", ");
  const week = (r: Row) => `week of ${new Date(`${r.w}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}`, month = (r: Row) => new Date(`${r.w}T12:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  add("stock", "Stock on the shelf", ings, (r) => n(r.told) > 0 && n(r.q) >= 0, nm, "Without it nobody can say what runs out, or what went missing.", (x) => `Stock ka data dena hai: ${three(x)} abhi shelf par kitna hai?`, "stock");
  if (money) add("prices", "What you really pay", ings, (r) => r.said === true || !examplePrice(nm(r), n(r.cost), n(r.bought) > 0), nm, "These are example prices from the installation, so food cost and profit are only a guess.", (x) => `Khareed ki asal qeemat deni hai: ${three(x)} kitne ka aata hai?`, "prices");
  add("recipes", "Recipes checked by you", items, (r) => r.has === true && r.checked === true, nm, "The recipes came with the software. If the grams are wrong, stock and food cost are wrong too.", (x) => `Recipe check karni hai: ${x[0]} mein kya kya aur kitna lagta hai?`, "recipes");
  add("bills", "Weeks with a purchase bill", weeks, (r) => r.ok === true, week, "Goods were sold in these weeks, but no bill says what was bought.", () => "Maal ke bills dene hain: kaunse hafton ke bill missing hain?");
  add("expenses", "Months with expenses", months, (r) => r.ok === true, month, "Rent, gas, electricity and salaries come off the profit only when they are entered.", () => "Kharche dene hain: kis mahine ka rent, gas aur bijli missing hai?");
  add("salaries", "Staff with a salary", staff, (r) => r.ok === true, nm, "Payroll needs it. It is set on the Staff page.", () => "Kis staff ki salary missing hai?");
  const percent = parts.length ? Math.floor((parts.reduce((t, p) => t + p.done / p.total, 0) / parts.length) * 100) : 100;
  return { percent, parts };
}

/** Never keeps the page or an answer from coming. */
export async function missingSafe(session: Session) {
  try { return await missingData(session); } catch (e) { console.error("[ai] missing data", e); return null; }
}

/* ───── a sheet to fill in: it comes back as a CSV file in the chat ───── */
const cell = (v: unknown) => { const t = String(v ?? ""), safe = /^[=+\-@\t]/.test(t) && Number.isNaN(Number(t)) ? `'${t}` : t; return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe; };
export async function sheet(session: Session, what: Sheet): Promise<string> {
  const db = await getDb(), big = (u: unknown) => (u === "g" ? "kg" : u === "ml" ? "l" : String(u));
  const out: unknown[][] = [];
  if (what === "recipes") {
    out.push(["Menu item", "Ingredient", "Quantity for one", "Unit"]);
    for (const r of (await db.execute(sql`select i.name as item, g.name as ingredient, r.quantity::float as q, u.code as unit from menu_items i left join recipes r on r.item_id = i.id left join ingredients g on g.id = r.ingredient_id left join units u on u.id = r.unit_id where i.is_active order by i.sort_order, i.name, g.name`)).rows as Row[]) out.push([r.item, r.ingredient, r.q, r.unit]);
  } else {
    out.push(what === "stock" ? ["Ingredient", "Quantity on the shelf now", "Unit"] : ["Ingredient", "Price in Rs", "For one"]);
    for (const p of (await db.execute(sql`select i.name, u.code as unit from ingredients i join units u on u.id = i.base_unit_id where i.is_active and exists (select 1 from recipes r where r.ingredient_id = i.id) order by i.name`)).rows as Row[]) out.push([p.name, "", big(p.unit)]);
  }
  return `\uFEFF${out.map((r) => r.map(cell).join(",")).join("\r\n")}\r\n`;
}
export const sheetNeeds = { stock: ["inventory.view"], prices: ["inventory.view", "money.view"], recipes: ["inventory.recipes"] } as const;
