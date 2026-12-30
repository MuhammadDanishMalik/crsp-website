import "server-only";
import { sql, type SQL } from "drizzle-orm";
import type { Session } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";

/** Records that look like tests. It only points at them and says why: whether one is real is for the person to say. */
export type Suspect = { kind: "order" | "expense" | "supplier" | "ingredient" | "menu item" | "customer" | "staff" | "bill"; id: string; name: string; why: string; canRemove: boolean };
const WORD = "\\m(test|testing|tester|demo|dummy|fake|sample|asdf\\w*|qwerty|abc|xyz)\\M";

export async function suspects(session: Session): Promise<{ list: Suspect[]; notDummy: string[] }> {
  const db = await getDb(), b = session.branchId, out: Suspect[] = [];
  const look = async (yes: boolean, kind: Suspect["kind"], canRemove: boolean, q: SQL) => { if (yes) for (const r of (await db.execute(q)).rows as { id: string; name: string; why: string }[]) out.push({ kind, id: r.id, name: r.name, why: r.why, canRemove }); };
  const money = session.can("money.view");
  await look(money && session.can("order.view_all"), "order", true, sql`select o.id::text, concat('Order ', o.order_no, ' of ', to_char(o.business_date, 'DD Mon'), ', Rs ', round(o.total / 100.0)) as name, case when o.total = 0 then 'the total is Rs 0' when coalesce(o.customer_name, c.name, '') ~* ${WORD} then concat('customer is called "', coalesce(o.customer_name, c.name), '"') else 'the note says it is a test' end as why
    from orders o left join customers c on c.id = o.customer_id where o.branch_id = ${b} and o.status not in ('voided', 'refunded', 'held') and (o.total = 0 or concat_ws(' ', o.customer_name, c.name, o.note) ~* ${WORD} or exists (select 1 from order_items l where l.order_id = o.id and l.note ~* ${WORD})) order by o.created_at desc limit 60`);
  await look(money && session.can("expense.create"), "expense", true, sql`select e.id::text, concat(c.name, ' of ', to_char(e.expense_date, 'DD Mon'), ', Rs ', round(e.amount / 100.0)) as name, concat('it says "', left(e.description, 60), '"') as why from expenses e join expense_categories c on c.id = e.category_id where e.branch_id = ${b} and e.description ~* ${WORD} order by e.expense_date desc limit 40`);
  await look(session.can("purchasing.manage"), "supplier", true, sql`select id::text, name, 'its name' as why from suppliers where is_active and name ~* ${WORD} limit 20`);
  await look(session.can("purchasing.manage"), "bill", false, sql`select h.id::text, concat(h.po_no, ' from ', s.name) as name, 'supplier or note looks like a test' as why from purchase_orders h join suppliers s on s.id = h.supplier_id where h.branch_id = ${b} and h.status <> 'cancelled' and concat_ws(' ', s.name, h.note) ~* ${WORD} limit 20`);
  await look(session.can("inventory.view"), "ingredient", true, sql`select i.id::text, i.name, case when i.name ~* ${WORD} then 'its name' else 'no recipe uses it, and nothing was ever bought, counted or sold: perhaps a double of another one' end as why from ingredients i where i.is_active and not exists (select 1 from recipes r where r.ingredient_id = i.id) and (i.name ~* ${WORD} or not exists (select 1 from stock_movements m where m.ingredient_id = i.id)) limit 40`);
  await look(session.can("menu.view"), "menu item", true, sql`select id::text, name, 'its name' as why from menu_items where is_active and name ~* ${WORD} limit 20`);
  await look(session.can("customer.view"), "customer", false, sql`select id::text, coalesce(name, 'no name') as name, case when name ~* ${WORD} then 'its name' else 'the phone number is not a real one' end as why from customers where name ~* ${WORD} or regexp_replace(phone, '[^0-9]', '', 'g') ~ '(0000000|1111111|1234567)$' limit 40`);
  await look(session.can("staff.view"), "staff", false, sql`select p.id::text, p.full_name as name, 'its name' as why from staff p where p.is_active and p.full_name ~* ${WORD} limit 20`);
  const notDummy: string[] = [];
  const [tax] = (await db.execute(sql`select count(*)::int as c from tax_invoices t join orders o on o.id = t.order_id where o.branch_id = ${b} and t.state = 'pending' and o.status <> 'voided'`)).rows as { c: number }[];
  if (tax?.c) notDummy.push(`${tax.c} tax invoices are waiting. They belong to real sales; only the FBR/PRA account is not connected. If the shop does not report to them, set Tax authority to none on the Branches page.`);
  return { list: out, notDummy };
}
