import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { getDb, type Db } from "@/lib/db/client";
import { runtimeEnv } from "@/lib/env";
import type { Permission } from "@/lib/domain/permissions";
import { mcpConfig } from "./config";
import { McpToolError, type McpUser } from "./types";

/**
 * CLIENT-SPECIFIC, and the ONLY way a tool reaches the database.
 *  - A tool can read only the views below. Each one is already cut down to the person's tenant and branches,
 *    lists its columns by name (no passwords, PINs, ID cards, full phone numbers, card or payment references, addresses)
 *    and asks for the permission of its page in the app.
 *  - Everything runs in one read-only transaction with a time limit, as a database user that may only read these columns
 *    (MCP_DATABASE_URL, deploy/mcp-readonly.sql).
 * A new column needs a line here AND in deploy/mcp-readonly.sql; a test compares the two.
 */
type Scope = { tenant: SQL; branches: SQL };
type View = { needs: Permission[]; body: (s: Scope) => SQL };

/** Phone and ID numbers typed into a name or a note. */
const clean = (c: string) => sql.raw(`regexp_replace(${c}, '[+]?[0-9][0-9 -]{7,}[0-9]', '(number)', 'g')`);
const end3 = (c: string) => sql.raw(`case when length(regexp_replace(coalesce(${c}, ''), '[^0-9]', '', 'g')) > 3 then right(regexp_replace(${c}, '[^0-9]', '', 'g'), 3) end`);

export const VIEWS = {
  branches: { needs: [], body: (s) => sql`select b.id, b.name, b.code, b.city from public.branches b where b.business_id = ${s.tenant} and b.id in ${s.branches}` },
  /** Names only, to say who did something. */
  people: { needs: [], body: (s) => sql`select p.id, p.full_name as name from public.staff p where p.business_id = ${s.tenant}` },
  orders: { needs: ["money.view"], body: (s) => sql`select o.id, o.branch_id, o.order_no, o.business_date, o.type::text as type, o.status::text as status, o.table_no, o.customer_id, ${clean("o.customer_name")} as customer_name, o.subtotal, o.discount_total, o.service_charge, o.delivery_charge, o.tax_total, o.total, o.amount_paid, o.created_by, o.voided_by, ${clean("o.void_reason")} as void_reason, o.created_at, o.completed_at from public.orders o where o.branch_id in ${s.branches}` },
  order_items: { needs: ["money.view"], body: (s) => sql`select l.id, l.order_id, l.item_id, l.name_snapshot as name, l.size_name, l.unit_price, l.quantity, l.discount_amount, l.line_total, l.cost_snapshot, l.is_voided from public.order_items l join public.orders o on o.id = l.order_id where o.branch_id in ${s.branches}` },
  order_extras: { needs: ["money.view"], body: (s) => sql`select m.order_item_id, m.name_snapshot as name, m.price_delta, m.is_removal from public.order_item_modifiers m join public.order_items l on l.id = m.order_item_id join public.orders o on o.id = l.order_id where o.branch_id in ${s.branches}` },
  payments: { needs: ["money.view"], body: (s) => sql`select p.order_id, p.branch_id, p.method::text as method, p.status::text as status, p.amount, p.created_at from public.payments p where p.branch_id in ${s.branches}` },
  refunds: { needs: ["money.view"], body: (s) => sql`select r.order_id, r.branch_id, r.kind, r.method, r.amount, ${clean("r.reason_code")} as reason, r.requested_by, r.approved_by, r.created_at from public.refunds r where r.branch_id in ${s.branches}` },
  customers: { needs: ["money.view", "customer.view"], body: (s) => sql`select c.id, ${clean("c.name")} as name, ${end3("c.phone")} as phone_end, c.loyalty_points, c.account_balance, c.is_corporate, c.created_at from public.customers c where c.business_id = ${s.tenant}` },
  categories: { needs: [], body: (s) => sql`select c.id, c.name from public.categories c where c.business_id = ${s.tenant}` },
  products: { needs: ["menu.view"], body: (s) => sql`select i.id, i.name, i.category_id, i.description, i.base_price, i.is_combo, i.is_active from public.menu_items i where i.business_id = ${s.tenant}` },
  /** Names only: the sales reports need them without the menu permission. */
  product_names: { needs: ["money.view"], body: (s) => sql`select i.id, i.name, i.category_id from public.menu_items i where i.business_id = ${s.tenant}` },
  product_sizes: { needs: ["menu.view"], body: (s) => sql`select z.item_id, z.name, z.price_delta, z.is_default from public.item_sizes z join public.menu_items i on i.id = z.item_id where i.business_id = ${s.tenant}` },
  branch_prices: { needs: ["menu.view"], body: (s) => sql`select b.branch_id, b.item_id, b.price, b.is_available, b.sold_out_reason from public.branch_menu_items b where b.branch_id in ${s.branches}` },
  recipes: { needs: ["inventory.recipes"], body: (s) => sql`select r.item_id, z.name as size, g.name as ingredient, r.quantity, u.code as unit from public.recipes r join public.menu_items i on i.id = r.item_id left join public.item_sizes z on z.id = r.size_id join public.ingredients g on g.id = r.ingredient_id join public.units u on u.id = r.unit_id where i.business_id = ${s.tenant}` },
  staff: { needs: ["staff.view"], body: (s) => sql`select p.id, p.full_name as name, r.name as role, p.is_active, p.hire_date from public.staff p join public.roles r on r.id = p.role_id where p.business_id = ${s.tenant} and exists (select 1 from public.staff_branches x where x.staff_id = p.id and x.branch_id in ${s.branches})` },
  staff_branches: { needs: ["staff.view"], body: (s) => sql`select x.staff_id, x.branch_id from public.staff_branches x where x.branch_id in ${s.branches}` },
  salaries: { needs: ["staff.view", "staff.salary_view"], body: (s) => sql`select p.id as staff_id, p.salary_type::text as salary_type, p.salary_amount from public.staff p where p.business_id = ${s.tenant} and exists (select 1 from public.staff_branches x where x.staff_id = p.id and x.branch_id in ${s.branches})` },
  attendance: { needs: ["attendance.manage"], body: (s) => sql`select a.staff_id, a.work_date, a.status::text as status, a.minutes_worked from public.attendance a where a.branch_id in ${s.branches}` },
  ingredients: { needs: ["inventory.view"], body: (s) => sql`select i.id, i.name, u.code as unit, i.avg_cost, i.is_imported, i.is_active from public.ingredients i join public.units u on u.id = i.base_unit_id where i.business_id = ${s.tenant}` },
  stock: { needs: ["inventory.view"], body: (s) => sql`select k.branch_id, k.ingredient_id, k.quantity, k.reorder_level from public.ingredient_stock k where k.branch_id in ${s.branches}` },
  stock_moves: { needs: ["inventory.view"], body: (s) => sql`select m.id, m.branch_id, m.ingredient_id, m.type::text as type, m.quantity, m.unit_cost, r.label as reason, m.created_by, m.created_at from public.stock_movements m left join public.reason_codes r on r.id = m.reason_code_id where m.branch_id in ${s.branches}` },
  stock_batches: { needs: ["inventory.view"], body: (s) => sql`select b.branch_id, b.ingredient_id, b.batch_no, b.expiry_date, b.quantity_remaining from public.stock_batches b where b.branch_id in ${s.branches}` },
  suppliers: { needs: ["purchasing.manage"], body: (s) => sql`select p.id, ${clean("p.name")} as name, p.is_importer, p.balance, p.is_active from public.suppliers p where p.business_id = ${s.tenant}` },
  purchases: { needs: ["purchasing.manage"], body: (s) => sql`select h.id, h.branch_id, h.supplier_id, h.po_no, h.status::text as status, h.expected_date, h.total, h.created_by, h.created_at from public.purchase_orders h where h.branch_id in ${s.branches}` },
  purchase_lines: { needs: ["purchasing.manage"], body: (s) => sql`select l.po_id, i.name as ingredient, u.code as unit, l.quantity, l.received_qty, l.unit_cost from public.purchase_order_lines l join public.purchase_orders h on h.id = l.po_id join public.ingredients i on i.id = l.ingredient_id join public.units u on u.id = i.base_unit_id where h.branch_id in ${s.branches}` },
  supplier_payments: { needs: ["purchasing.manage"], body: (s) => sql`select y.supplier_id, y.branch_id, y.amount, y.method, y.created_at from public.supplier_payments y where y.branch_id in ${s.branches}` },
  expenses: { needs: ["money.view", "expense.create"], body: (s) => sql`select e.id, e.branch_id, c.name as category, e.expense_date, e.amount, e.payment_source, ${clean("e.description")} as description, e.created_by from public.expenses e join public.expense_categories c on c.id = e.category_id where e.branch_id in ${s.branches}` },
  /** Totals only, for the profit report (its own permission in the app). */
  expense_totals: { needs: ["report.financial"], body: (s) => sql`select e.branch_id, c.name as category, e.expense_date, e.amount from public.expenses e join public.expense_categories c on c.id = e.category_id where e.branch_id in ${s.branches}` },
  shifts: { needs: ["report.staff"], body: (s) => sql`select h.id, h.branch_id, h.staff_id, h.status::text as status, h.opened_at, h.closed_at, h.opening_float, h.expected_cash, h.counted_cash, h.over_short from public.shifts h where h.branch_id in ${s.branches}` },
  cash_moves: { needs: ["report.staff"], body: (s) => sql`select c.shift_id, c.type::text as type, c.amount from public.cash_movements c where c.branch_id in ${s.branches}` },
  deliveries: { needs: ["money.view", "delivery.assign"], body: (s) => sql`select d.id, d.order_id, d.branch_id, d.rider_id, d.status::text as status, d.assigned_at, d.picked_at, d.delivered_at, d.cash_to_collect, d.cash_collected, ${clean("d.failure_reason")} as failure_reason, z.name as zone from public.deliveries d join public.orders o on o.id = d.order_id left join public.delivery_zones z on z.id = o.delivery_zone_id where d.branch_id in ${s.branches}` },
  /** What, who and when. Not the before/after values: they can hold anything. */
  activity: { needs: ["audit.view"], body: (s) => sql`select a.id, a.branch_id, a.action, a.entity, a.actor_id, a.approver_id, a.created_at from public.audit_logs a where a.business_id = ${s.tenant} and (a.branch_id is null or a.branch_id in ${s.branches})` },
} satisfies Record<string, View>;
export type ViewName = keyof typeof VIEWS;

export type Row = Record<string, unknown>;
type Tx = { execute: (q: SQL) => Promise<unknown> };

/** One tool call: the person's own window on the database. */
export class Data {
  constructor(private tx: Tx, readonly user: McpUser) {}

  can(p: Permission) { return this.user.permissions.has(p); }
  may(view: ViewName) { return VIEWS[view].needs.every((p) => this.can(p)); }

  /** `from ${d.from("orders")} o`: a view already limited to this person. Throws when they may not read it. */
  from(view: ViewName): SQL {
    if (!this.may(view)) throw new McpToolError("This account may not see that part of the business.", "not_allowed");
    const ids = this.user.branches.map((b) => sql`${b.id}::uuid`);
    return sql`(${VIEWS[view].body({ tenant: sql`${this.user.tenantId}::uuid`, branches: ids.length ? sql`(${sql.join(ids, sql`, `)})` : sql`(null::uuid)` })})`;
  }
  async rows<T extends Row = Row>(q: SQL): Promise<T[]> {
    const r = (await this.tx.execute(q)) as { rows?: T[] } | T[];
    return Array.isArray(r) ? [...r] : (r.rows ?? []);
  }
  async one<T extends Row = Row>(q: SQL): Promise<T | undefined> { return (await this.rows<T>(q))[0]; }

  /** Local date and time of the business, as text. */
  time(column: SQL): SQL { return sql`to_char(${column} at time zone ${this.user.timezone}, 'YYYY-MM-DD"T"HH24:MI')`; }
  /** The business day a moment belongs to. */
  day(column: SQL): SQL { return sql`(${column} at time zone ${this.user.timezone})::date`; }
  today(): string { return new Intl.DateTimeFormat("en-CA", { timeZone: this.user.timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()); }

  /** A branch by the name or code the person used, only from their own branches. */
  branchFilter(name: string | undefined, column: SQL): SQL {
    if (!name) return sql`true`;
    const want = name.trim().toLowerCase(), hit = this.user.branches.filter((b) => b.name.toLowerCase() === want || b.code.toLowerCase() === want);
    if (!hit.length) throw new McpToolError(`No branch with that name. Branches: ${this.user.branches.map((b) => b.name).join(", ")}.`, "not_found");
    return sql`${column} in (${sql.join(hit.map((b) => sql`${b.id}::uuid`), sql`, `)})`;
  }

  /** One page of rows plus the full count, both from the database. */
  async page<T extends Row = Row>(q: { select: SQL; from: SQL; where?: SQL[]; order: SQL }, p: { page: number; page_size: number }) {
    const where = q.where?.length ? sql` where ${sql.join(q.where, sql` and `)}` : sql``;
    const total = Number((await this.one(sql`select count(*)::float8 as n from ${q.from}${where}`))?.n ?? 0);
    const items = await this.rows<T>(sql`select ${q.select} from ${q.from}${where} order by ${q.order} limit ${p.page_size} offset ${(p.page - 1) * p.page_size}`);
    return { items, paging: paging(total, p) };
  }
}
export const paging = (total: number, p: { page: number; page_size: number }) =>
  ({ total_count: total, page: p.page, page_size: p.page_size, next_page: p.page * p.page_size < total ? p.page + 1 : null });

const g = globalThis as unknown as { __mcpReadDb?: { url: string; db: Db } };
/** The read-only user. Without MCP_DATABASE_URL (development only, see offReason) the app's own connection in a read-only transaction. */
async function readDb(): Promise<Db> {
  const url = runtimeEnv("MCP_DATABASE_URL");
  if (!url) return getDb();
  if (g.__mcpReadDb?.url !== url) {
    const client = postgres(url, { max: 4, prepare: false, idle_timeout: 60, connect_timeout: 10, connection: { application_name: "crsp-mcp", default_transaction_read_only: true } });
    g.__mcpReadDb = { url, db: drizzle(client) as unknown as Db };
  }
  return g.__mcpReadDb.db;
}

export async function withData<T>(user: McpUser, run: (d: Data) => Promise<T>): Promise<T> {
  const db = await readDb();
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql.raw(`set local statement_timeout to ${mcpConfig.limits.queryTimeoutMs}`));
      return run(new Data(tx as unknown as Tx, user));
    }, { accessMode: "read only", isolationLevel: "repeatable read" });
  } catch (e) {
    const code = (e as { code?: string; cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code;
    if (code === "57014") throw new McpToolError("That took too long. Ask for a shorter period.", "timeout");
    throw e;
  }
}
