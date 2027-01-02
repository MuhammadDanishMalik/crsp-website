import "server-only";
import { sql } from "drizzle-orm";
import { rows, type Account } from "./accounts";
import { signToken } from "./http";

export const publicUser = (a: Account) => ({ name: a.name, email: a.email, phone: a.phone, birthday: a.birthday });
export const session = async (a: Account) => ({ token: await signToken(a.id, a.token_version), user: publicUser(a) });

export type AppOrder = { id: string; orderNo: string; total: number; type: string; state: string; status: string; createdAt: string; items: string };

/** Only orders placed from this account: a phone number is not proof of who somebody is. */
export const ordersOf = (accountId: string) => rows<AppOrder>(sql`
  select o.id, o.order_no as "orderNo", o.total, o.type::text as type, w.state, o.status::text as status,
    to_char(o.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as "createdAt",
    coalesce((select string_agg(i.quantity || ' × ' || i.name_snapshot, ', ') from public.order_items i where i.order_id = o.id and not i.is_voided), '') as items
  from mobile.orders m join public.orders o on o.id = m.order_id join public.website_orders w on w.order_id = o.id
  where m.account_id = ${accountId}::uuid order by o.created_at desc limit 30`);

/** Real loyalty points, shown once one of this account's orders has been paid for in person (proof the phone is theirs). */
export async function pointsOf(accountId: string): Promise<number | null> {
  const [r] = await rows<{ points: number }>(sql`select c.loyalty_points as points from mobile.orders m
    join public.orders o on o.id = m.order_id join public.customers c on c.id = o.customer_id
    where m.account_id = ${accountId}::uuid and o.status = 'completed' order by o.created_at desc limit 1`);
  return r ? Number(r.points) : null;
}
