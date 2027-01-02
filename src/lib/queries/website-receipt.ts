import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import { PAY_ACCOUNTS } from "@/lib/domain/pay-accounts";
import type { Receipt } from "@/lib/website/guest-order";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * What the customer who placed a website order may see about it. The only key is the random id their own browser made
 * (it cannot be guessed, unlike the short order number), only website orders are answered, and no name, phone,
 * address, location or note is ever included: someone holding the id learns nothing about the person.
 */
export async function websiteReceipt(id: unknown): Promise<Receipt | null> {
  if (typeof id !== "string" || !UUID.test(id)) return null;
  const db = await getDb();
  const [row] = await db.select({ w: s.websiteOrders, o: s.orders }).from(s.websiteOrders).innerJoin(s.orders, eq(s.orders.id, s.websiteOrders.orderId)).where(eq(s.websiteOrders.orderId, id));
  if (!row) return null;
  const { w, o } = row;
  const [items, [prepaid]] = await Promise.all([
    db.select().from(s.orderItems).where(and(eq(s.orderItems.orderId, id), eq(s.orderItems.isVoided, false))),
    db.select({ status: s.payments.status, method: s.payments.method }).from(s.payments)
      .where(and(eq(s.payments.orderId, id), inArray(s.payments.method, ["easypaisa", "bank_transfer"]))).limit(1),
  ]);
  const mods = items.length ? await db.select().from(s.orderItemModifiers).where(inArray(s.orderItemModifiers.orderItemId, items.map((i) => i.id))) : [];
  const state = w.state as Receipt["state"];
  const paidBy = prepaid ? PAY_ACCOUNTS.find((a) => a.method === prepaid.method)?.label ?? "bank transfer" : null;
  return {
    orderNo: o.orderNo, state, cancelled: state !== "rejected" && o.status === "voided", done: o.status === "completed", pickup: o.type !== "delivery", createdAt: o.createdAt.toISOString(),
    payment: !prepaid ? "cod" : state === "rejected" ? "rejected" : prepaid.status === "confirmed" ? "confirmed" : "checking",
    paid: prepaid ? prepaid.status === "confirmed" : o.status === "completed", paidBy,
    items: items.map((i) => ({ name: i.nameSnapshot, qty: i.quantity, total: i.lineTotal, mods: mods.filter((m) => m.orderItemId === i.id).map((m) => m.nameSnapshot) })),
    subtotal: o.subtotal, discount: o.discountTotal, delivery: o.deliveryCharge, total: o.total,
  };
}
