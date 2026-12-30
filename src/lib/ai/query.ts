import "server-only";
import { sql, type SQL } from "drizzle-orm";
import type { Session } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { businessDate } from "@/lib/domain/dates";
import type { Permission } from "@/lib/domain/permissions";
import { rupees, type Chart, type Visual } from "./visuals";

/**
 * For the question nobody thought of: the AI writes one SELECT over the views below and the database answers.
 * It is held in from several sides, so a mistake or a trick text in the records cannot do harm:
 *  - it sees only these views. The search path is empty, so a real table is not found, and naming a schema is refused;
 *  - the views hold this branch only, no passwords, PINs, ID cards or payment set-up, and the last 3 digits of a phone;
 *  - each view asks for the permission of its admin page;
 *  - the transaction is read-only, and a query the database expects to be heavy is refused before it runs (the shop PC has one small database).
 */
type View = { needs: Permission[]; about: string; body: (branch: SQL) => SQL };
const rs = (c: string) => sql.raw(`round(${c} / 100.0, 2)`);
const local = (c: string) => sql.raw(`(${c} at time zone 'Asia/Karachi')`);
const end3 = (c: string) => sql.raw(`case when length(regexp_replace(coalesce(${c}, ''), '[^0-9]', '', 'g')) > 3 then right(regexp_replace(${c}, '[^0-9]', '', 'g'), 3) end`);
const noPhone = (c: string) => sql.raw(`regexp_replace(${c}, '[+]?[0-9][0-9 -]{7,}[0-9]', '(number)', 'g')`);

export const VIEWS: Record<string, View> = {
  orders: { needs: ["money.view"], about: "one row per order: order_id, order_no (starts again at 1 every day: link and look up by order_id), day (date), at (local time it was punched, not when it was cancelled), type (dine_in, takeaway, delivery, drive_thru, online), status (completed, voided, refunded, held, open…), total, discount, tax, delivery_charge, service_charge, customer_id, customer, cashier (who PUNCHED it), cancelled_by (who cancelled it: often another person), void_reason, table_no, zone, ready_at, completed_at",
    body: (b) => sql`select o.id as order_id, o.order_no, o.business_date as day, ${local("o.created_at")} as at, o.type::text as type, o.status::text as status, ${rs("o.total")} as total, ${rs("o.discount_total")} as discount, ${rs("o.tax_total")} as tax, ${rs("o.delivery_charge")} as delivery_charge, ${rs("o.service_charge")} as service_charge, o.customer_id, ${noPhone("coalesce(c.name, o.customer_name)")} as customer, p.full_name as cashier, case when o.status = 'voided' then coalesce(v.full_name, 'not recorded') end as cancelled_by, o.table_no, z.name as zone, o.void_reason, ${local("o.ready_at")} as ready_at, ${local("o.completed_at")} as completed_at from public.orders o left join public.customers c on c.id = o.customer_id left join public.staff p on p.id = o.created_by left join public.staff v on v.id = o.voided_by left join public.delivery_zones z on z.id = o.delivery_zone_id where o.branch_id = ${b}` },
  order_lines: { needs: ["money.view"], about: "one row per item in an order: line_id, order_id, item_id, item, category, size, qty, unit_price, line_total, cost (food cost of the whole line), sadqa, voided (boolean), cancelled_by, void_reason",
    body: (b) => sql`select l.id as line_id, l.order_id, l.item_id, l.name_snapshot as item, g.name as category, l.size_name as size, l.quantity::int as qty, ${rs("l.unit_price")} as unit_price, ${rs("l.line_total")} as line_total, ${rs("(l.cost_snapshot * l.quantity)")} as cost, ${rs("l.sadqa_amount")} as sadqa, l.is_voided as voided, case when l.is_voided then coalesce(v.full_name, 'not recorded') end as cancelled_by, l.void_reason from public.order_items l left join public.staff v on v.id = l.voided_by join public.orders o on o.id = l.order_id join public.menu_items i on i.id = l.item_id join public.categories g on g.id = i.category_id where o.branch_id = ${b}` },
  extras: { needs: ["money.view"], about: "extras and removals chosen on a line: line_id, extra, price, removed (boolean)",
    body: (b) => sql`select m.order_item_id as line_id, m.name_snapshot as extra, ${rs("m.price_delta")} as price, m.is_removal as removed from public.order_item_modifiers m join public.order_items l on l.id = m.order_item_id join public.orders o on o.id = l.order_id where o.branch_id = ${b}` },
  payments: { needs: ["money.view"], about: "order_id, method (cash, card, jazzcash, easypaisa…), status, amount, at",
    body: (b) => sql`select p.order_id, p.method::text as method, p.status::text as status, ${rs("p.amount")} as amount, ${local("p.created_at")} as at from public.payments p where p.branch_id = ${b}` },
  refunds: { needs: ["money.view"], about: "order_id, amount, method, reason, asked_by, approved_by, at",
    body: (b) => sql`select r.order_id, ${rs("r.amount")} as amount, r.method, r.reason_code as reason, q.full_name as asked_by, a.full_name as approved_by, ${local("r.created_at")} as at from public.refunds r left join public.staff q on q.id = r.requested_by left join public.staff a on a.id = r.approved_by where r.branch_id = ${b}` },
  customers: { needs: ["money.view", "customer.view"], about: "customer_id, name, phone_end (last 3 digits), points, owes (their account), corporate, since",
    body: () => sql`select c.id as customer_id, ${noPhone("c.name")} as name, ${end3("c.phone")} as phone_end, c.loyalty_points as points, ${rs("c.account_balance")} as owes, c.is_corporate as corporate, ${local("c.created_at")} as since from public.customers c` },
  staff: { needs: ["money.view", "staff.view"], about: "staff_id, name, role, active, hired",
    body: (b) => sql`select p.id as staff_id, p.full_name as name, r.name as role, p.is_active as active, p.hire_date as hired from public.staff p join public.roles r on r.id = p.role_id where exists (select 1 from public.staff_branches x where x.staff_id = p.id and x.branch_id = ${b})` },
  salaries: { needs: ["money.view", "staff.salary_view"], about: "staff_id, name, salary, salary_type (monthly, daily, hourly)",
    body: (b) => sql`select p.id as staff_id, p.full_name as name, ${rs("p.salary_amount")} as salary, p.salary_type::text as salary_type from public.staff p where exists (select 1 from public.staff_branches x where x.staff_id = p.id and x.branch_id = ${b})` },
  attendance: { needs: ["money.view", "attendance.manage"], about: "staff_id, name, day, status (present, late, absent, leave), clock_in, clock_out, minutes",
    body: (b) => sql`select a.staff_id, p.full_name as name, a.work_date as day, a.status::text as status, ${local("a.clock_in")} as clock_in, ${local("a.clock_out")} as clock_out, a.minutes_worked as minutes from public.attendance a join public.staff p on p.id = a.staff_id where a.branch_id = ${b}` },
  expenses: { needs: ["money.view", "expense.create"], about: "day, category, amount, paid_from, description, entered_by",
    body: (b) => sql`select e.expense_date as day, c.name as category, ${rs("e.amount")} as amount, e.payment_source as paid_from, ${noPhone("e.description")} as description, p.full_name as entered_by from public.expenses e join public.expense_categories c on c.id = e.category_id left join public.staff p on p.id = e.created_by where e.branch_id = ${b}` },
  cashier_shifts: { needs: ["report.financial", "money.view"], about: "cashier, opened, closed, status, start_cash, counted, expected, over_short (minus = cash missing)",
    body: (b) => sql`select p.full_name as cashier, ${local("h.opened_at")} as opened, ${local("h.closed_at")} as closed, h.status::text as status, ${rs("h.opening_float")} as start_cash, ${rs("h.counted_cash")} as counted, ${rs("h.expected_cash")} as expected, ${rs("h.over_short")} as over_short from public.shifts h left join public.staff p on p.id = h.staff_id where h.branch_id = ${b}` },
  ingredients: { needs: ["money.view", "inventory.view"], about: "ingredient_id, name, unit, in_stock, reorder_at, avg_cost (per unit), imported, active",
    body: (b) => sql`select i.id as ingredient_id, i.name, u.code as unit, coalesce(k.quantity, 0) as in_stock, coalesce(k.reorder_level, 0) as reorder_at, ${rs("i.avg_cost")} as avg_cost, i.is_imported as imported, i.is_active as active from public.ingredients i join public.units u on u.id = i.base_unit_id left join public.ingredient_stock k on k.ingredient_id = i.id and k.branch_id = ${b}` },
  stock_moves: { needs: ["money.view", "inventory.view"], about: "ingredient_id, ingredient, day, type (sale, purchase, wastage, count, adjustment…), qty (minus = went out), unit_cost, order_id, reason, by",
    body: (b) => sql`select m.ingredient_id, i.name as ingredient, ${local("m.created_at")}::date as day, m.type::text as type, m.quantity as qty, ${rs("m.unit_cost")} as unit_cost, m.order_id, r.label as reason, p.full_name as by from public.stock_movements m join public.ingredients i on i.id = m.ingredient_id left join public.reason_codes r on r.id = m.reason_code_id left join public.staff p on p.id = m.created_by where m.branch_id = ${b}` },
  recipes: { needs: ["money.view", "inventory.recipes"], about: "item_id, item, size, ingredient_id, ingredient, qty, unit",
    body: () => sql`select r.item_id, i.name as item, z.name as size, r.ingredient_id, g.name as ingredient, r.quantity as qty, u.code as unit from public.recipes r join public.menu_items i on i.id = r.item_id left join public.item_sizes z on z.id = r.size_id join public.ingredients g on g.id = r.ingredient_id join public.units u on u.id = r.unit_id` },
  menu: { needs: ["menu.view"], about: "item_id, item, category, price, on_menu, is_deal",
    body: () => sql`select i.id as item_id, i.name as item, g.name as category, ${rs("i.base_price")} as price, i.is_active as on_menu, i.is_combo as is_deal from public.menu_items i join public.categories g on g.id = i.category_id` },
  suppliers: { needs: ["money.view", "purchasing.manage"], about: "supplier_id, name, owed (what the shop owes them), active",
    body: () => sql`select s.id as supplier_id, s.name, ${rs("s.balance")} as owed, s.is_active as active from public.suppliers s` },
  bill_lines: { needs: ["money.view", "purchasing.manage"], about: "purchase bills, one row per line: bill_no, day, status, supplier_id, supplier, bill_total, ingredient_id, ingredient, qty, unit, unit_cost",
    body: (b) => sql`select h.po_no as bill_no, ${local("h.created_at")}::date as day, h.status::text as status, h.supplier_id, s.name as supplier, ${rs("h.total")} as bill_total, l.ingredient_id, i.name as ingredient, l.quantity as qty, u.code as unit, ${rs("l.unit_cost")} as unit_cost from public.purchase_orders h join public.suppliers s on s.id = h.supplier_id join public.purchase_order_lines l on l.po_id = h.id join public.ingredients i on i.id = l.ingredient_id join public.units u on u.id = i.base_unit_id where h.branch_id = ${b}` },
  supplier_payments: { needs: ["money.view", "purchasing.manage"], about: "supplier_id, supplier, day, amount, method",
    body: (b) => sql`select y.supplier_id, s.name as supplier, ${local("y.created_at")}::date as day, ${rs("y.amount")} as amount, y.method from public.supplier_payments y join public.suppliers s on s.id = y.supplier_id where y.branch_id = ${b}` },
};

const FUNCTIONS = new Set("count sum avg min max round abs ceil ceiling floor greatest least coalesce nullif lower upper trim length left right substring replace split_part concat string_agg array_agg bool_or bool_and to_char date_trunc date_part extract age make_date row_number rank dense_rank ntile lag lead first_value last_value percentile_cont percentile_disc mode corr stddev variance sign mod power sqrt cast numeric date time interval position initcap btrim unnest array_length regr_slope".split(" "));
const BEFORE_PAREN = new Set("in and or not as over filter from join on where select when then else case by having exists any all some union except intersect using distinct between limit offset group within values lateral like ilike is with materialized end".split(" "));
const MAX_COST = 400_000, MAX_ROWS = 100;

/** Why this text may not be run, or null. The database's own limits stand behind it. */
export function refuse(query: string, schemas: string[] = []): string | null {
  const q = query.trim().replace(/;\s*$/, "");
  if (q.length > 4000) return "The query is too long";
  if (/["\\$;`]|--|\/\*/.test(q)) return 'Leave out double quotes, backslashes, $, semicolons and comments';
  const bare = q.replace(/'[^']*'/g, "''").toLowerCase();
  if (!/^(select|with)\b/.test(bare)) return "Only one SELECT";
  let open = 0;
  for (const c of bare) { if (c === "(") open++; else if (c === ")" && --open < 0) return "The brackets do not match"; }
  if (open || bare.replace(/''/g, "").includes("'")) return "The brackets or quotes do not match";
  if (/\b(recursive|into|table|for\s+(update|share|no|key))\b|\bpg_|\binformation_schema\b|\b(public|drizzle|auth|storage|extensions|vault)\s*\./.test(bare)) return "Only the listed views can be read, by their plain names";
  const named = schemas.find((s) => new RegExp(`(^|[^a-z0-9_.])${s.toLowerCase().replace(/\W/g, "\\$&")}\\s*\\.`).test(bare));
  if (named) return `"${named}." cannot be used`;
  for (const m of bare.matchAll(/([a-z_][a-z0-9_]*)\s*\(/g)) if (!FUNCTIONS.has(m[1]) && !BEFORE_PAREN.has(m[1])) return `${m[1]}( cannot be used`;
  return null;
}

export const mayQuery = (session: Session) => session.can("money.view") && session.can("report.sales");
export const viewsFor = (session: Session) => Object.entries(VIEWS).filter(([, v]) => v.needs.every((p) => session.can(p)));

export async function query(session: Session, a: { title: string; sql: string; moneyColumns?: string[]; chart?: "none" | "bars" | "columns" }): Promise<{ data: object; visual?: Visual } | { problem: string }> {
  const text = a.sql.trim().replace(/;\s*$/, ""), views = viewsFor(session), db = await getDb();
  const early = refuse(text);
  if (early) return { problem: early };
  const used = views.filter(([name]) => new RegExp(`\\b${name}\\b`, "i").test(text));
  if (!used.length) return { problem: `Read from one of these: ${views.map(([n]) => n).join(", ")}` };
  const full = sql`with ${sql.join(used.map(([name, v]) => sql`${sql.raw(name)} as (${v.body(sql`${session.branchId}::uuid`)})`), sql`, `)} select * from (${sql.raw(text)}) answer limit ${sql.raw(String(MAX_ROWS + 1))}`;
  const list = (r: unknown) => (Array.isArray(r) ? r : (r as { rows: unknown[] }).rows) as Record<string, unknown>[]; // the two drivers answer differently
  let rows: Record<string, unknown>[];
  try {
    const got = await db.transaction(async (tx) => {
      const late = refuse(text, list(await tx.execute(sql`select nspname::text as n from pg_catalog.pg_namespace`)).map((x) => String(x.n)));
      if (late) return late;
      await tx.execute(sql`set local search_path to pg_catalog`);
      await tx.execute(sql`set local statement_timeout to 8000`);
      const plan = list(await tx.execute(sql`explain (format json) ${full}`))[0]["QUERY PLAN"], root = (typeof plan === "string" ? JSON.parse(plan) : plan) as { Plan: { "Total Cost": number } }[];
      if (root[0].Plan["Total Cost"] > MAX_COST) return "This would be too heavy for the shop's computer. Filter by day first, or join on order_id.";
      return list(await tx.execute(full));
    }, { accessMode: "read only" });
    if (typeof got === "string") return { problem: got };
    rows = got;
  } catch (e) {
    const why = String(((e as { cause?: Error }).cause ?? (e as Error)).message ?? "").split("\n")[0].slice(0, 200);
    return { problem: `The database says: ${why}. Correct the query and try again.` };
  }
  const plain = (v: unknown) => (v instanceof Date ? v.toISOString().replace("T", " ").slice(0, 16) : typeof v === "string" && /^-?\d+\.\d+$/.test(v) ? Math.round(Number(v) * 1000) / 1000 : typeof v === "bigint" ? Number(v) : typeof v === "string" && /^-?\d{1,15}$/.test(v) ? Number(v) : v);
  const out = rows.slice(0, MAX_ROWS).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, plain(v)])));
  const data = { rows: out, moreRows: rows.length > MAX_ROWS || undefined };
  const cols = Object.keys(out[0] ?? {}), numbers = cols.filter((c) => out.every((r) => r[c] === null || typeof r[c] === "number")), label = cols.find((c) => !numbers.includes(c));
  const isMoney = (c: string) => !!a.moneyColumns?.includes(c), say = (c: string, v: unknown) => (isMoney(c) ? rupees(Number(v) * 100) : typeof v === "number" ? v.toLocaleString("en-PK") : String(v ?? "none"));
  const words = (c: string) => { const w = c.replace(/_/g, " "); return w.charAt(0).toUpperCase() + w.slice(1); };
  const look = { title: a.title.slice(0, 80), period: `as of ${businessDate()}`, href: "/admin/reports" };
  if (out.length === 1 && cols.length <= 4) return { data, visual: { ...look, tiles: cols.map((c) => ({ label: words(c), value: say(c, out[0][c]).slice(0, 40) })), charts: [] } };
  if (!out.length) return { data: { rows: [], note: "No record fits. Check the filter (exact names, dates) before you say there is none." } };
  if (out.length < 2 || !label || !numbers.length || a.chart === "none") return { data };
  const by = numbers.find(isMoney) ?? numbers[0], up = a.chart === "columns";
  const chart: Chart = { title: `${words(by)} by ${words(label).toLowerCase()}`, kind: up ? "columns" : "bars", money: isMoney(by), names: ["Amount"], points: out.slice(0, up ? 62 : 8).map((r) => ({ label: String(r[label] ?? "none").slice(0, 40), a: Number(r[by] ?? 0) * (isMoney(by) ? 100 : 1) })) };
  return { data, visual: { ...look, tiles: [], charts: [chart] } };
}
