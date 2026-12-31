import { sql } from "drizzle-orm";
import { z } from "zod";
import { branchInput, checkOrder, counted, id, like, missing, money, pageInput, rangeInput, say, searchInput, tool } from "../tool";

const listSuppliers = tool({
  name: "list_suppliers", title: "List suppliers", needs: ["purchasing.manage"],
  description: "Suppliers with what the business owes them, the biggest debt first. Returns the total owed to ALL matching suppliers.",
  input: z.strictObject({ ...searchInput, only_owed: z.boolean().default(false).describe("Only suppliers that are owed money."), ...pageInput }),
  async run(d, a) {
    const where = [sql`true`], S = d.from("suppliers");
    if (a.search) where.push(sql`p.name ilike ${like(a.search)}`);
    if (a.only_owed) where.push(sql`p.balance > 0`);
    const { items, paging } = await d.page({ select: sql`p.id, p.name, p.balance::float8 as owed, p.is_importer as importer, p.is_active as active`, from: sql`${S} p`, where, order: sql`p.balance desc, p.name, p.id` }, a);
    const owed = (await d.one(sql`select coalesce(sum(p.balance), 0)::float8 as n from ${S} p where ${sql.join(where, sql` and `)}`))!.n;
    return { summary: `${counted(paging.total_count, "supplier")} found, ${say(d, owed)} owed in total.`, data: { total_owed: money(owed), suppliers: items.map((s) => ({ ...s, owed: money(s.owed) })), paging } };
  },
});

const getSupplier = tool({
  name: "get_supplier", title: "Supplier details", needs: ["purchasing.manage"],
  description: "One supplier: what is owed, total bought and paid, the 10 newest purchases and the 10 newest payments. Needs the id from list_suppliers or search_records.",
  input: z.strictObject({ id }),
  async run(d, a) {
    const s = await d.one(sql`select p.id, p.name, p.balance::float8 as owed, p.is_importer as importer, p.is_active as active from ${d.from("suppliers")} p where p.id = ${a.id}::uuid`);
    if (!s) throw missing("supplier");
    const bought = (await d.one(sql`select count(*)::float8 as n, coalesce(sum(h.total), 0)::float8 as total from ${d.from("purchases")} h where h.supplier_id = ${a.id}::uuid and h.status <> 'cancelled'`))!;
    const paid = (await d.one(sql`select coalesce(sum(y.amount), 0)::float8 as total from ${d.from("supplier_payments")} y where y.supplier_id = ${a.id}::uuid`))!;
    const purchases = await d.rows(sql`select h.id, h.po_no as number, ${d.day(sql`h.created_at`)}::text as day, h.status, h.total::float8 as total from ${d.from("purchases")} h where h.supplier_id = ${a.id}::uuid order by h.created_at desc limit 10`);
    const payments = await d.rows(sql`select ${d.day(sql`y.created_at`)}::text as day, y.amount::float8 as amount, y.method from ${d.from("supplier_payments")} y where y.supplier_id = ${a.id}::uuid order by y.created_at desc limit 10`);
    return { summary: `${s.name}: ${say(d, s.owed)} owed, ${counted(Number(bought.n), "purchase")}.`, data: { supplier: { ...s, owed: money(s.owed), purchases: bought.n, total_bought: money(bought.total), total_paid: money(paid.total) }, newest_purchases: purchases.map((p) => ({ ...p, total: money(p.total) })), newest_payments: payments.map((p) => ({ ...p, amount: money(p.amount) })) } };
  },
});

const STATUS = ["draft", "ordered", "partial", "received", "cancelled"] as const;
const listPurchases = tool({
  name: "list_purchases", title: "List purchases", needs: ["purchasing.manage"],
  description: "Purchase orders and bills from suppliers, newest first, with filters for days, supplier, status and branch. Returns the total of ALL matching purchases without cancelled ones.",
  input: z.strictObject({ ...rangeInput, ...branchInput, supplier_id: id.optional(), status: z.enum(STATUS).optional(), ...pageInput }),
  async run(d, a) {
    checkOrder(a.from, a.to);
    const H = d.from("purchases"), where = [d.branchFilter(a.branch, sql`h.branch_id`)];
    if (a.from) where.push(sql`${d.day(sql`h.created_at`)} >= ${a.from}::date`);
    if (a.to) where.push(sql`${d.day(sql`h.created_at`)} <= ${a.to}::date`);
    if (a.supplier_id) where.push(sql`h.supplier_id = ${a.supplier_id}::uuid`);
    if (a.status) where.push(sql`h.status = ${a.status}`);
    const { items, paging } = await d.page({ select: sql`h.id, h.po_no as number, ${d.day(sql`h.created_at`)}::text as day, s.name as supplier, b.name as branch, h.status, h.expected_date::text as expected, h.total::float8 as total`, from: sql`${H} h join ${d.from("suppliers")} s on s.id = h.supplier_id join ${d.from("branches")} b on b.id = h.branch_id`, where, order: sql`h.created_at desc, h.id` }, a);
    const total = (await d.one(sql`select coalesce(sum(h.total) filter (where h.status <> 'cancelled'), 0)::float8 as n from ${H} h where ${sql.join(where, sql` and `)}`))!.n;
    return { summary: `${counted(paging.total_count, "purchase")} found, ${say(d, total)} in total.`, data: { total_without_cancelled: money(total), purchases: items.map((p) => ({ ...p, total: money(p.total) })), paging } };
  },
});

const getPurchase = tool({
  name: "get_purchase", title: "Purchase details", needs: ["purchasing.manage"],
  description: "One purchase with its lines: ingredient, quantity ordered and received, and cost per unit. Needs the id from list_purchases.",
  input: z.strictObject({ id }),
  async run(d, a) {
    const p = await d.one(sql`select h.id, h.po_no as number, ${d.day(sql`h.created_at`)}::text as day, s.name as supplier, b.name as branch, h.status, h.expected_date::text as expected, h.total::float8 as total, k.name as made_by from ${d.from("purchases")} h join ${d.from("suppliers")} s on s.id = h.supplier_id join ${d.from("branches")} b on b.id = h.branch_id left join ${d.from("people")} k on k.id = h.created_by where h.id = ${a.id}::uuid`);
    if (!p) throw missing("purchase");
    const lines = await d.rows(sql`select l.ingredient, l.quantity::float8 as quantity, l.received_qty::float8 as received, l.unit, l.unit_cost::float8 as unit_cost, round(l.quantity * l.unit_cost)::float8 as line_total from ${d.from("purchase_lines")} l where l.po_id = ${a.id}::uuid order by l.ingredient`);
    return { summary: `Purchase ${p.number} from ${p.supplier}: ${p.status}, ${say(d, p.total)}.`, data: { purchase: { ...p, total: money(p.total) }, lines: lines.map((l) => ({ ...l, unit_cost: money(l.unit_cost), line_total: money(l.line_total) })) } };
  },
});
export const purchasingTools = [listSuppliers, getSupplier, listPurchases, getPurchase];
