"use server";

import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import { audit } from "@/lib/auth/audit";
import { PermissionError, getSession } from "@/lib/auth/session";
import { restoreForOrder } from "@/lib/inventory/stock";
import { cancelInvoiceFor } from "@/lib/tax/fiscalize";
import { publish } from "@/lib/realtime/bus";
import { getOpenShift } from "@/lib/queries/shift";

export type WebsiteOrderRow = {
  orderId: string; orderNo: string; state: "new" | "accepted" | "rejected"; createdAt: string; total: number; deliveryCharge: number;
  customerName: string; address: string; mapsUrl: string | null; note: string | null;
  items: { name: string; qty: number; mods: string[]; note: string | null }[];
  phone: string; whatsapp: string; pickup: boolean; paid: boolean;
  /** paid before delivery (Easypaisa / bank): staff check the transaction ID and screenshot before accepting */
  prepaid: { method: string; ref: string; proofUrl: string | null; confirmed: boolean } | null;
};

async function kitchenSession() {
  const session = await getSession();
  if (!session) throw new PermissionError("Not signed in");
  if (!session.can("order.create") && !session.can("kds.view")) throw new PermissionError("You cannot manage website orders");
  return session;
}

/** Website orders of the last 24 hours (new first) for the POS "Website" tab. */
export async function listWebsiteOrders(): Promise<{ ok: true; rows: WebsiteOrderRow[]; newCount: number } | { ok: false; error: string }> {
  try {
    const session = await kitchenSession();
    const db = await getDb();
    const since = new Date(Date.now() - 24 * 3600_000);
    const w = await db.select({ w: s.websiteOrders, o: s.orders }).from(s.websiteOrders).innerJoin(s.orders, eq(s.orders.id, s.websiteOrders.orderId))
      .where(and(eq(s.websiteOrders.branchId, session.branchId), gte(s.websiteOrders.createdAt, since))).orderBy(desc(s.websiteOrders.createdAt)).limit(100);
    const ids = w.map((r) => r.o.id);
    const items = ids.length ? await db.select().from(s.orderItems).where(and(inArray(s.orderItems.orderId, ids), eq(s.orderItems.isVoided, false))) : [];
    const mods = items.length ? await db.select().from(s.orderItemModifiers).where(inArray(s.orderItemModifiers.orderItemId, items.map((i) => i.id))) : [];
    const customerIds = [...new Set(w.map((r) => r.o.customerId).filter((x): x is string => !!x))];
    const prepaidRows = ids.length ? await db.select({ orderId: s.payments.orderId, method: s.payments.method, ref: s.payments.referenceNo, proof: s.payments.providerRef, status: s.payments.status })
      .from(s.payments).where(and(inArray(s.payments.orderId, ids), inArray(s.payments.method, ["easypaisa", "bank_transfer"]), eq(s.payments.provider, "website"))) : [];
    const people = customerIds.length ? await db.select({ id: s.customers.id, phone: s.customers.phone }).from(s.customers).where(inArray(s.customers.id, customerIds)) : [];
    const rank = { new: 0, accepted: 1, rejected: 2 } as const;
    const rows: WebsiteOrderRow[] = w.map(({ w: x, o }) => {
      return {
        orderId: o.id, orderNo: o.orderNo, state: x.state as WebsiteOrderRow["state"], createdAt: o.createdAt.toISOString(), total: o.total, deliveryCharge: o.deliveryCharge,
        customerName: o.customerName ?? "", address: o.deliveryAddress ?? "", mapsUrl: x.lat != null && x.lng != null ? `https://www.google.com/maps?q=${x.lat},${x.lng}` : null, note: x.note,
        items: items.filter((i) => i.orderId === o.id).map((i) => ({ name: i.nameSnapshot, qty: i.quantity, note: i.note, mods: mods.filter((m) => m.orderItemId === i.id).map((m) => m.nameSnapshot) })),
        pickup: o.type !== "delivery", paid: o.status === "completed",
        prepaid: ((p) => (p ? { method: p.method === "bank_transfer" ? "UBL Bank" : "Easypaisa", ref: p.ref ?? "", proofUrl: p.proof, confirmed: p.status === "confirmed" } : null))(prepaidRows.find((p) => p.orderId === o.id)), phone: people.find((c) => c.id === o.customerId)?.phone ?? x.phone, whatsapp: x.whatsapp ?? x.phone, // an edited phone number wins
      };
    }).sort((a, b) => rank[a.state] - rank[b.state]);
    return { ok: true, rows, newCount: rows.filter((r) => r.state === "new").length };
  } catch (e) {
    if (e instanceof PermissionError) return { ok: false, error: e.message };
    console.error(e);
    return { ok: false, error: "Could not load website orders" };
  }
}

/** The kitchen accepts (the order goes to the kitchen screen and the Deliveries board) or rejects (voided, stock put back). */
export async function decideWebsiteOrder(orderId: string, decision: "accept" | "reject"): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const session = await kitchenSession();
    const db = await getDb();
    const [row] = await db.select({ w: s.websiteOrders, o: s.orders }).from(s.websiteOrders).innerJoin(s.orders, eq(s.orders.id, s.websiteOrders.orderId))
      .where(and(eq(s.websiteOrders.orderId, orderId), eq(s.websiteOrders.branchId, session.branchId)));
    if (!row) return { ok: false, error: "Order not found" };
    if (row.w.state !== "new") return { ok: false, error: `This order was already ${row.w.state}` };
    const now = new Date();
    const shift = decision === "accept" ? await getOpenShift(session.terminalId, session.staffId) : null; // read before the transaction opens
    await db.transaction(async (tx) => {
      await tx.update(s.websiteOrders).set({ state: decision === "accept" ? "accepted" : "rejected", decidedAt: now, decidedBy: session.staffId }).where(eq(s.websiteOrders.orderId, orderId));
      if (decision === "accept") {
        // from here it is an ordinary order of the person and till that accepted it (their shift, their list, they can edit it)
        await tx.update(s.orders).set({ status: "sent", updatedAt: now, createdBy: session.staffId, ...(shift ? { shiftId: shift.id, terminalId: shift.terminalId } : {}) }).where(eq(s.orders.id, orderId));
        if (shift) await tx.update(s.payments).set({ shiftId: shift.id }).where(eq(s.payments.orderId, orderId));
        // Paid before delivery (Easypaisa / bank): accepting means the staff member checked the money arrived.
        await tx.update(s.payments).set({ status: "confirmed", confirmedAt: now, confirmedBy: session.staffId })
          .where(and(eq(s.payments.orderId, orderId), eq(s.payments.provider, "website"), eq(s.payments.status, "pending_verification")));
        // (also counts a payment someone already verified on the "pending payments" screen)
        const pre = await tx.select({ amount: s.payments.amount }).from(s.payments).where(and(eq(s.payments.orderId, orderId), eq(s.payments.provider, "website"), eq(s.payments.status, "confirmed")));
        const paidBefore = pre.reduce((a, p) => a + p.amount, 0);
        if (paidBefore) await tx.update(s.orders).set({ amountPaid: paidBefore }).where(eq(s.orders.id, orderId));
        if (row.o.type === "delivery") await tx.insert(s.deliveries).values({ orderId, branchId: row.o.branchId, cashToCollect: Math.max(0, row.o.total - paidBefore) }).onConflictDoNothing();
      } else {
        await tx.update(s.payments).set({ status: "refunded" }).where(eq(s.payments.orderId, orderId));
        await restoreForOrder(tx, orderId, row.o.branchId, session.staffId);
        if (row.o.customerId && (row.o.loyaltyPointsEarned || row.o.loyaltyPointsRedeemed)) {
          const back = row.o.loyaltyPointsRedeemed - row.o.loyaltyPointsEarned;
          await tx.insert(s.loyaltyTransactions).values({ customerId: row.o.customerId, orderId, points: back, reason: "Website order rejected" });
          await tx.update(s.customers).set({ loyaltyPoints: sql`${s.customers.loyaltyPoints} + ${back}` }).where(eq(s.customers.id, row.o.customerId));
        }
        await tx.update(s.orders).set({ status: "voided", voidedBy: session.staffId, voidReason: "Website order rejected by the kitchen", updatedAt: now }).where(eq(s.orders.id, orderId));
      }
    });
    if (decision === "reject") await cancelInvoiceFor(orderId, "Website order rejected");
    await audit(session, { action: decision === "accept" ? "website.accept" : "website.reject", entity: "order", entityId: orderId });
    publish(session.branchId, { type: decision === "accept" ? "kds.changed" : "order.voided", orderId });
    revalidatePath("/admin/orders");
    return { ok: true };
  } catch (e) {
    if (e instanceof PermissionError) return { ok: false, error: e.message };
    console.error(e);
    return { ok: false, error: "Something went wrong" };
  }
}

/** A website pickup order was collected: the customer paid cash at the counter. */
export async function markPickupPaid(orderId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const session = await kitchenSession();
    const db = await getDb();
    const [o] = await db.select().from(s.orders).where(and(eq(s.orders.id, orderId), eq(s.orders.branchId, session.branchId)));
    if (!o || o.type === "delivery") return { ok: false, error: "Not a website pickup order" };
    const [w] = await db.select({ state: s.websiteOrders.state }).from(s.websiteOrders).where(eq(s.websiteOrders.orderId, orderId));
    if (!w) return { ok: false, error: "Not a website pickup order" };
    if (w.state !== "accepted") return { ok: false, error: "Accept the order first" };
    if (o.status === "completed") return { ok: true };
    if (o.status === "voided") return { ok: false, error: "This order was cancelled" };
    const shift = await getOpenShift(session.terminalId, session.staffId); // read before the transaction opens
    const now = new Date();
    await db.transaction(async (tx) => {
      await tx.update(s.payments).set({ status: "confirmed", confirmedAt: now, confirmedBy: session.staffId, amount: o.total, tendered: o.total, ...(shift ? { shiftId: shift.id } : {}) })
        .where(and(eq(s.payments.orderId, orderId), eq(s.payments.status, "pending")));
      await tx.update(s.orders).set({ status: "completed", amountPaid: o.total, completedAt: now, updatedAt: now }).where(eq(s.orders.id, orderId));
    });
    await audit(session, { action: "website.pickup_paid", entity: "order", entityId: orderId });
    publish(session.branchId, { type: "order.updated", orderId });
    return { ok: true };
  } catch (e) {
    if (e instanceof PermissionError) return { ok: false, error: e.message };
    console.error(e);
    return { ok: false, error: "Something went wrong" };
  }
}
