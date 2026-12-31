import { sql } from "drizzle-orm";
import { z } from "zod";
import { ApiError, accountIdOf, body, handle, rateLimit } from "@/lib/app-api/http";
import { findById, rows } from "@/lib/app-api/accounts";
import { ordersOf } from "@/lib/app-api/profile";
import { placeWebsiteOrder } from "@/lib/actions/orders";

export const dynamic = "force-dynamic";

export const GET = handle(async (req) => ({ orders: await ordersOf(await accountIdOf(req)) }));

const schema = z.object({
  clientId: z.uuid(), pickup: z.boolean(), pickupIn: z.number().int().min(0).max(240).optional(),
  serviceType: z.enum(["dine_in", "takeaway"]).optional(), tableNo: z.string().max(10).optional(), // added for the app's Dine-in / Takeaway choice; old apps just omit them
  address: z.string().max(300).default(""), lat: z.number().optional(), lng: z.number().optional(), note: z.string().max(200).optional(),
  lines: z.array(z.object({ itemId: z.uuid(), quantity: z.number().int().min(1).max(20), modifierIds: z.array(z.uuid()).max(30) })).min(1).max(40),
});

/** Same rules, prices and kitchen queue as a website order; name and phone come from the verified account. */
export const POST = handle(async (req) => {
  rateLimit(req, "order", 15);
  const id = await accountIdOf(req);
  const account = await findById(id);
  if (!account?.verified) throw new ApiError("Please sign in again", 401);
  const v = await body(req, schema);
  const r = await placeWebsiteOrder({ ...v, name: account.name, phone: account.phone });
  if (!r.ok) throw new ApiError(r.error);
  await rows(sql`insert into mobile.orders (order_id, account_id) values (${r.orderId}::uuid, ${id}::uuid) on conflict do nothing`);
  return { orderNo: r.orderNo, total: r.total };
});
