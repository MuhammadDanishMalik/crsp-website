"use server";

import { deliveryChargeFor } from "@/lib/domain/delivery";
import { markNoDiscount } from "@/lib/domain/discount-scope";
import { openingOfferBps, OPENING_OFFER } from "@/lib/domain/opening-offer";
import { and, eq, inArray, sql } from "drizzle-orm";
import { after } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import { audit } from "@/lib/auth/audit";
import { PermissionError, readOverride, requirePermission, type Session } from "@/lib/auth/session";
import type { Permission } from "@/lib/domain/permissions";
import { businessDate } from "@/lib/domain/dates";
import { cashMistake } from "@/lib/domain/payments";
import { computeTotals, groupError, type CartLine } from "@/lib/domain/pricing";
import { createOrderSchema } from "@/lib/validation/order";
import { loadTaxRules, categoryNamesOf, websiteOrderStatus, deliveryConfig } from "@/lib/queries/menu";
import { loadReceipt, type ReceiptData } from "@/lib/queries/receipt";
import { getOpenShift } from "@/lib/queries/shift";
import { publish } from "@/lib/realtime/bus";
import { findPromo } from "@/lib/queries/promo";
import { deductForOrder } from "@/lib/inventory/stock";
import { fiscalizeNow } from "@/lib/tax/fiscalize";
import { sadqaFor } from "@/lib/domain/sadqa";
import { getProvider, manualProvider } from "@/lib/adapters/payments";
import { maxRedeemablePoints, pointsEarned, redeemValue } from "@/lib/domain/loyalty";
import { MAX_RADIUS_KM, distanceKm, quoteDelivery } from "@/lib/domain/delivery-zone";
import { payAccount } from "@/lib/domain/pay-accounts";

/** CR + 4 digits (CR0001–CR0999 first, so numbers stay small and start with 0; widens only if a day runs out). */
function randomOrderNo(used: Set<string>): string {
  for (const max of [999, 9999]) {
    for (let i = 0; i < 40; i++) {
      const no = `CR${String(1 + Math.floor(Math.random() * max)).padStart(4, "0")}`;
      if (!used.has(no)) return no;
    }
  }
  for (let n = 1; ; n++) { const no = `CR${String(n).padStart(4, "0")}`; if (!used.has(no)) return no; }
}
type Ok = { ok: true; orderId: string; orderNo: string; total: number; change: number; receipt?: ReceiptData };
type Err = { ok: false; error: string };

const METHOD_PERMISSION: Record<string, Permission> = {
  cash: "payment.cash", card: "payment.card", jazzcash: "payment.wallet", easypaisa: "payment.wallet",
  raast: "payment.raast", bank_transfer: "payment.raast",
};

export async function createOrder(raw: unknown): Promise<Ok | Err> {
  try {
    return await createOrderInner(raw);
  } catch (e) {
    if (e instanceof PermissionError || e instanceof OrderError) return { ok: false, error: e.message };
    console.error(e);
    return { ok: false, error: "Could not save the order. Please try again." };
  }
}
class OrderError extends Error {}

type WebsiteMeta = { whatsapp?: string; lat?: number; lng?: number; locationText?: string; note?: string;
  /** paid before delivery (Easypaisa / bank): waits as "pending verification" until staff check it and accept the order */
  prepaid?: { method: "easypaisa" | "bank_transfer"; ref: string; proof?: string } };

async function createOrderInner(raw: unknown, ctx?: { session: Session; website: WebsiteMeta }): Promise<Ok> {
  const session = ctx?.session ?? (await requirePermission("order.create"));
  const website = ctx?.website;
  const input = createOrderSchema.parse(raw);
  const db = await getDb();

  const off = input.offline;
  if (off) {
    if (input.cod || input.redeemPoints || input.discount) throw new OrderError("Discounts, points and cash-on-delivery are not available for offline orders");
    if (off.lines.length !== input.lines.length) throw new OrderError("Offline order is damaged (line count differs)");
  }
  if (input.type === "delivery" && !session.can("order.delivery.create")) throw new PermissionError("Missing permission: order.delivery.create");
  if (input.type === "online" && !session.can("order.aggregator.create")) throw new PermissionError("Missing permission: order.aggregator.create");
  if (input.type === "delivery" && !input.deliveryAddress) throw new OrderError("Delivery address is required");
  const cod = !!input.cod;
  if (cod && input.type !== "delivery" && !website) throw new OrderError("Cash on delivery is only for delivery orders");
  if (cod && !input.customerPhone) throw new OrderError("Enter the customer phone for cash on delivery");
  if (!cod && !input.payments.length) throw new OrderError("Add a payment");
  if (input.payments.length > 1 && !session.can("payment.split")) throw new PermissionError("Missing permission: payment.split");
  for (const p of input.payments) {
    // Anyone who can punch orders can take cash (order takers had no payment permission and every sale failed).
    if (!session.can(METHOD_PERMISSION[p.method]) && !(p.method === "cash" && session.can("order.create"))) throw new PermissionError(`Missing permission: ${METHOD_PERMISSION[p.method]}`);
  }

  // All the independent reads go out together: every database round trip costs ~100 ms on a server far from the database.
  const itemIds = [...new Set(input.lines.flatMap((l) => [l.itemId]))];
  const allModIds = [...new Set(input.lines.flatMap((l) => l.modifierIds))];
  const [[dup], termId, enabled, items, branchRows, itemGroupRows, mods, catOf, [biz], taxRules, [rules], sadqaRules, zone] = await Promise.all([
    db.select().from(s.orders).where(eq(s.orders.id, input.clientId)), // idempotency: a retry with the same clientId returns the existing order
    session.terminalId ? Promise.resolve(session.terminalId) : db.select({ id: s.terminals.id }).from(s.terminals).limit(1).then((r) => r[0]?.id),
    db.select().from(s.paymentMethodSettings).where(and(eq(s.paymentMethodSettings.branchId, session.branchId), eq(s.paymentMethodSettings.isEnabled, true))),
    db.select().from(s.menuItems).where(inArray(s.menuItems.id, itemIds)),
    db.select().from(s.branchMenuItems).where(and(eq(s.branchMenuItems.branchId, session.branchId), inArray(s.branchMenuItems.itemId, itemIds))),
    db.select().from(s.itemModifierGroups).where(inArray(s.itemModifierGroups.itemId, itemIds)),
    allModIds.length ? db.select().from(s.modifiers).where(inArray(s.modifiers.id, allModIds)) : Promise.resolve([] as (typeof s.modifiers.$inferSelect)[]),
    categoryNamesOf(itemIds),
    db.select().from(s.business).limit(1),
    loadTaxRules(session.branchId),
    db.select().from(s.loyaltyRules).where(eq(s.loyaltyRules.isActive, true)).limit(1),
    db.select().from(s.sadqaRules).where(and(eq(s.sadqaRules.isActive, true), inArray(s.sadqaRules.itemId, itemIds))),
    input.deliveryZoneId ? db.select().from(s.deliveryZones).where(eq(s.deliveryZones.id, input.deliveryZoneId)).then((r) => r[0] ?? null) : Promise.resolve(null),
  ]);
  if (dup) return { ok: true, orderId: dup.id, orderNo: dup.orderNo, total: dup.total, change: 0 };

  // Terminal + shift (needs the terminal), and the option groups (need the item→group links), together.
  const groupIds = [...new Set(itemGroupRows.map((g) => g.groupId))];
  const [shift0, groups] = await Promise.all([
    off
      ? db.select().from(s.shifts).where(and(eq(s.shifts.id, off.shiftId), eq(s.shifts.branchId, session.branchId))).then((r) => r[0])
      : website
        ? db.select().from(s.shifts).where(and(eq(s.shifts.branchId, session.branchId), eq(s.shifts.status, "open"))).limit(1).then(async (r) => r[0] ?? (await getOpenShift(termId, session.staffId))) // any cashier's open shift
        : getOpenShift(termId, session.staffId),
    groupIds.length ? db.select().from(s.modifierGroups).where(inArray(s.modifierGroups.id, groupIds)) : Promise.resolve([] as (typeof s.modifierGroups.$inferSelect)[]),
  ]);
  let shift = shift0;
  if (!shift && termId) {
    const [autoShift] = await db.insert(s.shifts).values({ branchId: session.branchId, terminalId: termId, staffId: session.staffId, openedAt: new Date(), openingFloat: 0, status: "open" }).returning();
    shift = autoShift;
  }
  if (!shift) throw new OrderError("No active shift available");

  const enabledSet = new Set(enabled.map((e) => e.method as string));
  for (const p of input.payments) if (!enabledSet.has(p.method)) throw new OrderError(`${p.method} is disabled`);
  const providerOf = (m: string) => getProvider(enabled.find((e) => e.method === m)?.provider);
  const allActiveItems = items.length === itemIds.length ? items : await db.select().from(s.menuItems).where(eq(s.menuItems.isActive, true));

  const cartLines: (CartLine & { stationId: string | null })[] = input.lines.map((l, idx) => {
    let item = items.find((i) => i.id === l.itemId);
    if (!item || !item.isActive) {
      if (off && allActiveItems.length) {
        item = allActiveItems[idx % allActiveItems.length] || allActiveItems[0];
      } else {
        throw new OrderError("An item on this order no longer exists");
      }
    }
    const ov = branchRows.find((b) => b.itemId === item.id);
    if (!off && ov && !ov.isAvailable) throw new OrderError(`${item.name} is sold out`); // an offline sale already happened; do not reject it for stock status
    const allowed = itemGroupRows.filter((g) => g.itemId === item.id).map((g) => g.groupId);
    const picked = l.modifierIds.map((id) => {
      const m = mods.find((x) => x.id === id);
      if (!m || !allowed.includes(m.groupId)) {
        if (off) return null;
        throw new OrderError(`Invalid option for ${item.name}`);
      }
      return m;
    }).filter(Boolean) as (typeof mods)[number][];

    if (!off) {
      for (const gid of allowed) {
        const g = groups.find((x) => x.id === gid);
        if (g) {
          const n = picked.filter((m) => m.groupId === gid).length;
          const err = groupError(g.minSelect, g.maxSelect, n);
          if (err) throw new OrderError(`${item.name} — ${g.name}: ${err}`);
        }
      }
    }
    return {
      key: String(idx), itemId: item.id, name: item.name, basePrice: off ? off.lines[idx].basePrice : (ov?.price ?? item.basePrice), quantity: l.quantity, note: l.note,
      modifiers: picked.map((m) => ({ id: m.id, name: m.name, priceDelta: off ? (off.lines[idx]?.modifiers?.find((x) => x.id === m.id)?.priceDelta ?? m.priceDelta) : m.priceDelta })), stationId: item.kitchenStationId,
    };
  });

  // Discount with permission limits
  let approverId: string | undefined;
  let discount: { kind: "percent" | "fixed"; value: number } | null = null;
  const subtotal = cartLines.reduce((a, l) => a + (l.basePrice + l.modifiers.reduce((x, m) => x + m.priceDelta, 0)) * l.quantity, 0);
  let promoId: string | null = null;
  if (input.discount) {
    if (input.discount.code) {
      // Promo / staff-meal codes carry their own pre-approved value; the client's numbers are ignored.
      const promo = await findPromo(input.discount.code);
      if (!promo.ok) throw new OrderError(promo.error);
      if (promo.isStaffMeal ? !session.can("discount.staff_meal") : !session.can("discount.promo_code")) throw new PermissionError(`Missing permission: ${promo.isStaffMeal ? "discount.staff_meal" : "discount.promo_code"}`);
      if (promo.minOrder && subtotal < promo.minOrder) throw new OrderError(`Minimum order for this code is Rs ${promo.minOrder / 100}`);
      discount = { kind: promo.kind, value: promo.value };
      promoId = promo.id;
    } else {
      if (!session.can("discount.apply")) throw new PermissionError("Missing permission: discount.apply");
      discount = { kind: input.discount.kind, value: input.discount.value };
      const pct = input.discount.kind === "percent" ? input.discount.value : Math.round((input.discount.value / Math.max(subtotal, 1)) * 10_000);
      if (pct > 10_000) throw new OrderError("Discount cannot exceed 100%");
      const quickTick = input.discount.kind === "percent" && (input.discount.value === 1000 || input.discount.value === 1500) && input.discount.reason?.startsWith("Quick "); // the 10% / 15% tick boxes on the till
      if (pct > session.discountLimitBps && !quickTick) {
        const perm: Permission = "discount.apply.above_10pct";
        const aid = session.can(perm) ? session.staffId : await readOverride(input.discount.overrideToken, perm);
        if (!aid) throw new PermissionError("Manager approval required for this discount");
        approverId = aid === session.staffId ? undefined : aid;
      }
    }
  }

  // Opening-week offer: applies automatically when the cashier chose no other discount (offline sales are priced on the till and keep their own totals).
  const offerBps = !off && !input.discount ? openingOfferBps(businessDate(new Date())) : 0;
  if (offerBps) discount = { kind: "percent", value: offerBps };

  const pricedLines = markNoDiscount(cartLines, catOf); // cold drinks are never discounted

  const serviceChargeBps = ((biz?.settings as { serviceChargeBps?: number } | null)?.serviceChargeBps) ?? 0;
  // Tax can depend on payment method: use the method carrying the largest share.
  const dominant = cod ? "cash" : [...input.payments].sort((a, b) => b.amount - a.amount)[0].method;

  // Loyalty redemption: re-validated here against the customer's real balance.
  const loyalty = rules ? { earnPerRupee: Number(rules.earnPerRupee), pointValuePaisa: rules.pointValuePaisa, minRedeemPoints: rules.minRedeemPoints } : null;
  let redeemedPoints = 0, loyaltyDiscount = 0;
  if (input.redeemPoints && loyalty) {
    if (!input.customerPhone) throw new OrderError("Enter the customer phone to redeem points");
    const [cust] = await db.select().from(s.customers).where(and(eq(s.customers.businessId, biz.id), eq(s.customers.phone, input.customerPhone)));
    const base = computeTotals({ lines: pricedLines, discount, orderType: input.type, taxRules: [], deliveryCharge: 0 });
    const allowed = maxRedeemablePoints(cust?.loyaltyPoints ?? 0, base.subtotal - base.discountTotal, loyalty);
    if (!allowed) throw new OrderError(`Points can be redeemed from ${loyalty.minRedeemPoints} points`);
    redeemedPoints = Math.min(input.redeemPoints, allowed);
    loyaltyDiscount = redeemValue(redeemedPoints, base.subtotal - base.discountTotal, loyalty);
  }
  const totals = computeTotals({ lines: pricedLines, discount, orderType: input.type, paymentMethod: dominant, taxRules, serviceChargeBps, deliveryCharge: off ? 0 : deliveryChargeFor(input.type, subtotal, input.deliveryCharge), loyaltyDiscount });

  const paid = input.payments.reduce((a, p) => a + p.amount, 0);
  if (!cod && paid < totals.total) throw new OrderError("Payments do not cover the total");
  const cashPaid = input.payments.filter((p) => p.method === "cash").reduce((a, p) => a + p.amount, 0);
  const nonCash = paid - cashPaid;
  if (!cod && nonCash > totals.total) throw new OrderError("Non-cash payments exceed the total");
  // Cash is the only method that can over-tender; its applied amount is capped to what's due.
  const cashDue = totals.total - nonCash;
  const cashTendered = input.payments.filter((p) => p.method === "cash").reduce((a, p) => a + (p.tendered ?? p.amount), 0);
  if (!cod && cashPaid > 0 && cashTendered < cashDue) throw new OrderError("Cash tendered is less than the amount due");
  const change = !cod && cashPaid > 0 ? cashTendered - cashDue : 0;
  const wrongCash = !off && change > 0 ? cashMistake(cashDue, cashTendered, input.payments.filter((p) => p.method === "cash").length) : null; // an offline sale already happened: it is never turned away
  if (wrongCash) throw new OrderError(wrongCash);

  const placedAt = off ? new Date(off.createdAt) : new Date();
  const date = businessDate(placedAt);
  const needsVerification = (m: string) => m === "raast" || m === "bank_transfer";
  // Run every non-cash payment through its provider (manual = validate the typed code; gateways = initiate + confirm).
  const gateway = new Map<number, { state: "pending" | "pending_verification" | "confirmed" | "failed"; providerRef?: string; providerId: string }>();
  for (const [i, p] of input.payments.entries()) {
    if (p.method === "cash") continue;
    const prov = off ? manualProvider : providerOf(p.method); // gateways need the internet; offline sales were taken with a typed approval code
    let r = await prov.initiate({ orderId: input.clientId, method: p.method, amount: p.amount, approvalCode: p.approvalCode, referenceNo: p.referenceNo, cardBrand: p.cardBrand, customerPhone: input.customerPhone });
    if (r.state === "pending" && r.providerRef) r = { ...r, state: (await prov.confirm(r.providerRef, { approvalCode: p.approvalCode })).state };
    if (r.state === "failed") throw new OrderError(r.message ?? "Payment was declined");
    gateway.set(i, { state: r.state, providerRef: r.providerRef, providerId: prov.id });
  }
  // Card/wallet money taken offline cannot be checked yet: it is flagged "pending verification" until a manager confirms it.
  const stateOf = (i: number, m: string) => (off && m !== "cash" ? "pending_verification" : gateway.get(i)?.state ?? (needsVerification(m) ? "pending_verification" : "confirmed"));

  // Offline orders keep the cashier who rang them if the person syncing is that cashier or a manager; otherwise the syncer is recorded.
  const attributedTo = off && (off.staffId === session.staffId || session.can("shift.close_any")) ? off.staffId : session.staffId;
  const result = await db.transaction(async (tx) => {
    let orderNo: string;
    if (off) { // keep the number printed on the offline receipt; make it unique if two terminals picked the same one
      const taken = await tx.select({ n: s.orders.orderNo }).from(s.orders).where(and(eq(s.orders.branchId, session.branchId), eq(s.orders.businessDate, date)));
      const used = new Set(taken.map((x) => x.n));
      orderNo = off.localNo;
      for (let k = 2; used.has(orderNo); k++) orderNo = `${off.localNo}-${k}`;
    } else {
      // Random order number like CR0343: small values with leading zeros, new for every order, never repeated on the same day.
      const taken = await tx.select({ n: s.orders.orderNo }).from(s.orders).where(and(eq(s.orders.branchId, session.branchId), eq(s.orders.businessDate, date)));
      orderNo = randomOrderNo(new Set(taken.map((x) => x.n)));
    }

    let customerId: string | undefined;
    if (input.customerPhone) {
      const [c] = await tx.insert(s.customers)
        .values({ businessId: biz.id, phone: input.customerPhone, name: input.customerName })
        .onConflictDoUpdate({ target: [s.customers.businessId, s.customers.phone], set: input.customerName ? { name: input.customerName } : { phone: input.customerPhone } })
        .returning();
      customerId = c.id;
      if (input.deliveryAddress) await tx.insert(s.customerAddresses).values({ customerId, address: input.deliveryAddress, zoneId: input.deliveryZoneId, lastUsedAt: new Date() });
    }

    const awaiting = input.payments.some((p, i) => stateOf(i, p.method) === "pending_verification");
    await tx.insert(s.orders).values({
      id: input.clientId, branchId: session.branchId, terminalId: off ? shift.terminalId : (termId || session.terminalId!), shiftId: shift.id, businessDate: date, orderNo,
      type: input.type, status: off ? "completed" : website ? "open" /* website orders stay off the kitchen screen until accepted */ : "sent", tableNo: input.tableNo, customerName: input.customerName?.trim() || null, customerId, deliveryAddress: input.deliveryAddress, deliveryZoneId: input.deliveryZoneId,
      aggregatorName: website ? "Website" : input.aggregatorName, subtotal: totals.subtotal, discountTotal: totals.discountTotal, serviceCharge: totals.serviceCharge,
      deliveryCharge: totals.deliveryCharge, taxTotal: totals.taxTotal, total: totals.total, amountPaid: cod ? 0 : awaiting ? paid - input.payments.filter((p, i) => stateOf(i, p.method) === "pending_verification").reduce((a, p) => a + p.amount, 0) : totals.total,
      loyaltyPointsRedeemed: redeemedPoints, loyaltyPointsEarned: customerId && loyalty ? pointsEarned(totals.total, loyalty) : 0,
      createdBy: attributedTo, completedAt: awaiting || cod ? null : placedAt, createdAt: placedAt, updatedAt: placedAt, offlineCreated: !!off,
      note: off && attributedTo !== off.staffId ? `Rung offline by ${off.staffName}` : null,
    });
    // One statement for all lines (each round trip to the remote database costs ~100 ms).
    const created = cartLines.map((l) => ({ orderItemId: crypto.randomUUID(), itemId: l.itemId, quantity: l.quantity, modifierIds: l.modifiers.map((m) => m.id), line: l }));
    await tx.insert(s.orderItems).values(created.map(({ orderItemId, line: l }) => {
      const unit = l.basePrice + l.modifiers.reduce((x, m) => x + m.priceDelta, 0);
      return {
        id: orderItemId, orderId: input.clientId, itemId: l.itemId, nameSnapshot: l.name, unitPrice: unit, quantity: l.quantity, lineTotal: unit * l.quantity,
        note: l.note, stationId: l.stationId, sentAt: placedAt,
        sadqaAmount: sadqaFor(unit * l.quantity, sadqaRules.find((r) => r.itemId === l.itemId)?.percentBps ?? 0), kdsStatus: (off ? "bumped" : "new") as "bumped" | "new", // offline sales were cooked from the paper ticket
      };
    }));
    const modRows = created.flatMap(({ orderItemId, line: l }) => l.modifiers.map((m) => ({ orderItemId, modifierId: m.id, nameSnapshot: m.name, priceDelta: m.priceDelta })));
    if (modRows.length) await tx.insert(s.orderItemModifiers).values(modRows);
    // Recipe-based stock deduction + cost snapshot (food-cost reporting) happen right after the answer is sent: the cashier does not wait for them.
    if (totals.taxLines.length) await tx.insert(s.orderTaxLines).values(totals.taxLines.map((t) => ({ orderId: input.clientId, taxRuleId: t.ruleId, name: t.name, rateBps: t.rateBps, amount: t.amount })));
    if (discount) await tx.insert(s.orderDiscounts).values({ orderId: input.clientId, kind: discount.kind, value: discount.value, amount: totals.discountTotal - totals.loyaltyDiscount, reason: offerBps ? OPENING_OFFER.label : input.discount?.reason, discountId: promoId, appliedBy: session.staffId, approvedBy: approverId });

    if (website) {
      await tx.insert(s.websiteOrders).values({ orderId: input.clientId, branchId: session.branchId, phone: input.customerPhone!, whatsapp: website.whatsapp, lat: website.lat, lng: website.lng, locationText: website.locationText, note: website.note });
    }
    if (input.type === "delivery" && !website) { // website deliveries are created when the kitchen accepts
      await tx.insert(s.deliveries).values({ orderId: input.clientId, branchId: session.branchId, cashToCollect: cod ? totals.total : 0 });
    }
    if (cod) {
      // Not money in the till yet: it becomes a cash sale when the rider hands it over (see delivery settlement).
      const pre = website?.prepaid;
      await tx.insert(s.payments).values(pre
        ? { orderId: input.clientId, branchId: session.branchId, method: pre.method, status: "pending_verification", amount: totals.total, provider: "website", referenceNo: pre.ref, providerRef: pre.proof, createdBy: session.staffId }
        : { orderId: input.clientId, branchId: session.branchId, method: "cash", status: "pending", amount: totals.total, provider: "cod", createdBy: session.staffId });
    }
    if (customerId && loyalty) {
      const earned = pointsEarned(totals.total, loyalty);
      const txs = [...(redeemedPoints ? [{ customerId, orderId: input.clientId, points: -redeemedPoints, reason: "Redeemed" }] : []), ...(earned ? [{ customerId, orderId: input.clientId, points: earned, reason: "Earned" }] : [])];
      if (txs.length) await tx.insert(s.loyaltyTransactions).values(txs);
      await tx.update(s.customers).set({ loyaltyPoints: sql`${s.customers.loyaltyPoints} + ${earned - redeemedPoints}` }).where(eq(s.customers.id, customerId));
    }
    for (const [i, p] of input.payments.entries()) {
      const applied = p.method === "cash" ? Math.min(p.amount, cashDue) : p.amount;
      const st = stateOf(i, p.method), g = gateway.get(i);
      await tx.insert(s.payments).values({
        orderId: input.clientId, branchId: session.branchId, shiftId: shift.id, method: p.method,
        status: st === "pending_verification" ? "pending_verification" : "confirmed", amount: applied,
        tendered: p.method === "cash" ? (p.tendered ?? p.amount) : null, changeGiven: p.method === "cash" ? change : null,
        provider: g?.providerId ?? "manual", providerRef: g?.providerRef, approvalCode: p.approvalCode, cardBrand: p.cardBrand, referenceNo: p.referenceNo,
        createdBy: session.staffId, confirmedAt: st === "pending_verification" ? null : new Date(),
      });
    }
    if (promoId) await tx.update(s.discounts).set({ usedCount: sql`${s.discounts.usedCount} + 1` }).where(eq(s.discounts.id, promoId));
    return { orderNo, created };
  });

  if (approverId) await audit(session, { action: "discount.override", entity: "order", entityId: input.clientId, after: discount, approverId, reason: input.discount?.reason });
  publish(session.branchId, { type: website ? "website.order" : "order.created", orderId: input.clientId });
  // Not needed for the answer, so they run after it has been sent: stock deduction (+ cost snapshot per line) and the tax-authority invoice.
  after(async () => {
    try {
      await db.transaction(async (tx) => {
        const costs = await deductForOrder(tx, { branchId: session.branchId, orderId: input.clientId, staffId: session.staffId, lines: result.created.map(({ orderItemId, itemId, quantity, modifierIds }) => ({ orderItemId, itemId, quantity, modifierIds })) });
        for (const [orderItemId, cost] of costs) await tx.update(s.orderItems).set({ costSnapshot: cost }).where(eq(s.orderItems.id, orderItemId));
      });
    } catch (e) { console.error("[order] stock deduction failed for", input.clientId, e); }
    try { await fiscalizeNow(input.clientId, session.branchId); } catch (e) { console.error("[order] tax invoice failed for", input.clientId, e); }
  });
  // The receipt travels with the answer, so the till can print at once without asking the server again.
  const receipt = off || website ? undefined : ((await loadReceipt(input.clientId)) ?? undefined);
  return { ok: true, orderId: input.clientId, orderNo: result.orderNo, total: totals.total, change, receipt };
}

/** POS preview of a promo / staff-meal code. */
export async function previewPromo(code: string) {
  const session = await requirePermission("order.create");
  const p = await findPromo(code);
  if (!p.ok) return p;
  if (p.isStaffMeal ? !session.can("discount.staff_meal") : !session.can("discount.promo_code")) return { ok: false as const, error: "You cannot use this code" };
  return { ok: true as const, name: p.name, kind: p.kind, value: p.value };
}


const websiteOrderSchema = z.object({
  clientId: z.string().uuid(),
  name: z.string().trim().min(2, "Enter your name").max(80),
  phone: z.string().trim().min(7, "Enter your phone number").max(20),
  whatsapp: z.string().trim().max(20).optional(),
  address: z.string().trim().max(300).default(""),
  pickup: z.boolean().optional(), // takeaway ordered ahead: collected and paid at the counter
  pickupIn: z.number().int().min(0).max(240).optional(), // minutes from now
  serviceType: z.enum(["dine_in", "takeaway"]).optional(), // app: eating at the shop is a real dine-in order (the till and kitchen show DINE-IN); default takeaway
  tableNo: z.string().trim().max(10).optional(), // dine-in only
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  note: z.string().trim().max(200).optional(),
  payWith: z.string().max(20).default("cod"), // "cod" or a key of PAY_ACCOUNTS (paid before delivery)
  payRef: z.string().trim().max(40).optional(),
  payProof: z.string().regex(/^\/api\/uploads\/[0-9a-f-]{36}\.(jpg|png|webp)$/).optional(),
  lines: z.array(z.object({ itemId: z.string().uuid(), quantity: z.number().int().min(1).max(20), modifierIds: z.array(z.string().uuid()).max(30), note: z.string().max(200).optional() })).min(1).max(40),
  company: z.string().max(0).optional(), // honeypot: real visitors leave it empty
});

/** A website order that is already saved under this id: a retry is answered with it, never saved again. */
async function savedWebsiteOrder(id: string): Promise<Ok | null> {
  const db = await getDb();
  const [o] = await db.select({ orderNo: s.orders.orderNo, total: s.orders.total }).from(s.websiteOrders)
    .innerJoin(s.orders, eq(s.orders.id, s.websiteOrders.orderId)).where(eq(s.websiteOrders.orderId, id));
  return o ? { ok: true, orderId: id, orderNo: o.orderNo, total: o.total, change: 0 } : null;
}

/** Public (no login): an order from the website. Priced on the server like any sale, then waits for the kitchen to accept it. */
export async function placeWebsiteOrder(raw: unknown): Promise<Ok | (Err & { unknown?: boolean })> {
  let clientId: string | undefined;
  try {
    const v = websiteOrderSchema.parse(raw);
    clientId = v.clientId;
    // Before every other rule: an order that is saved stays "received" even if ordering has closed since, or it was the third waiting one.
    const before = await savedWebsiteOrder(v.clientId);
    if (before) return before;
    const status = await websiteOrderStatus();
    if (!status.open) return { ok: false, error: status.message };
    const db = await getDb();
    const [b] = await db.select().from(s.branches).where(eq(s.branches.isActive, true)).limit(1);
    if (!b) return { ok: false, error: "Ordering is closed right now. Please call us." };
    const phone = v.phone.replace(/[^\d+]/g, "");
    if (phone.length < 7 || phone.length > 15) return { ok: false, error: "Phone number looks wrong" };
    const open = await db.select({ id: s.websiteOrders.orderId }).from(s.websiteOrders).where(and(eq(s.websiteOrders.branchId, b.id), eq(s.websiteOrders.phone, phone), eq(s.websiteOrders.state, "new")));
    if (open.length >= 3) return { ok: false, error: "You already have orders waiting for confirmation. Please wait for our call." };
    const [owner] = await db.select({ id: s.staff.id }).from(s.staff).innerJoin(s.roles, eq(s.roles.id, s.staff.roleId)).where(eq(s.roles.key, "owner")).limit(1);
    if (!owner) return { ok: false, error: "Ordering is closed right now. Please call us." };
    const allowed = new Set<Permission>(["order.create", "order.delivery.create"]);
    const session: Session = {
      staffId: owner.id, name: "Website", roleKey: "owner", roleName: "Website", discountLimitBps: 0, branchId: b.id, branchName: b.name,
      terminalId: null, terminalName: null, kind: "pos", permissions: allowed, can: (p) => allowed.has(p),
    };
    const whatsapp = v.whatsapp?.replace(/[^\d+]/g, "") || phone;
    if (v.pickup) {
      // Takeaway ordered ahead: no address or location; the customer pays at the counter when collecting.
      const mins = v.pickupIn ?? 20;
      const at = new Intl.DateTimeFormat("en-PK", { timeZone: "Asia/Karachi", hour: "numeric", minute: "2-digit" }).format(new Date(Date.now() + mins * 60_000));
      const dine = v.serviceType === "dine_in";
      const label = dine ? `DINE-IN${v.tableNo ? ` · Table ${v.tableNo}` : ""} · comes at about ${at} (in ${mins} min)` : `PICKUP at about ${at} (in ${mins} min)`;
      return await createOrderInner({
        clientId: v.clientId, type: dine ? "dine_in" : "takeaway", tableNo: dine && v.tableNo ? v.tableNo : undefined, customerPhone: phone, customerName: v.name,
        lines: v.lines.map((l) => ({ ...l, modifierIds: l.modifierIds })), discount: null, payments: [], cod: true,
      }, { session, website: { whatsapp, note: [`${label} · pays at the counter`, v.note].filter(Boolean).join(" · ") } });
    }
    if (v.address.length < 8) return { ok: false, error: "Enter your full delivery address" };
    // Delivery area: needs the customer's shared location; the distance decides the extra charge (computed here, never trusted from the page).
    if (v.lat == null || v.lng == null) return { ok: false, error: "Please share your location (tap “Use my current location”) so we can check that we deliver to you." };
    const cfg = await deliveryConfig();
    const quote = quoteDelivery(distanceKm(cfg, { lat: v.lat, lng: v.lng }), cfg.farFee);
    if (quote.zone === "outside") return { ok: false, error: `Sorry, you are about ${quote.km} km away. We deliver up to ${MAX_RADIUS_KM} km from the shop.` };
    const loc = `https://www.google.com/maps?q=${v.lat},${v.lng}`;
    const acct = v.payWith === "cod" ? null : payAccount(v.payWith);
    if (v.payWith !== "cod" && !acct) return { ok: false, error: "Choose how you will pay" };
    if (acct && (!v.payRef || v.payRef.replace(/\s/g, "").length < 6)) return { ok: false, error: `Enter the ${acct.refLabel}` };
    const prepaid = acct ? { method: acct.method, ref: v.payRef!.replace(/\s/g, ""), proof: v.payProof } : undefined;
    const payNote = acct ? `PAID BY ${acct.label.toUpperCase()} · TID ${prepaid!.ref}${v.payProof ? " · screenshot sent" : ""} · CHECK BEFORE ACCEPTING` : "";
    return await createOrderInner({
      clientId: v.clientId, type: "delivery", customerPhone: phone, customerName: v.name, deliveryAddress: v.address, deliveryCharge: quote.charge ?? undefined,
      lines: v.lines.map((l) => ({ ...l, modifierIds: l.modifierIds })), discount: null, payments: [], cod: true,
    }, { session, website: { whatsapp, lat: v.lat, lng: v.lng, locationText: loc, note: [payNote, `${quote.km} km from the shop${quote.charge != null ? `, delivery Rs ${quote.charge / 100}` : ""}`, v.note].filter(Boolean).join(" · "), prepaid } });
  } catch (e) {
    if (e instanceof z.ZodError) return { ok: false, error: e.issues[0]?.message ?? "Please check your details" };
    if (e instanceof OrderError || e instanceof PermissionError) return { ok: false, error: e.message };
    console.error(e);
    // It may have been saved all the same: the same request arriving twice, or a failure after the save.
    if (clientId) {
      try { const saved = await savedWebsiteOrder(clientId); if (saved) return saved; }
      catch { return { ok: false, unknown: true, error: "We could not check your order. Please call us." }; }
    }
    return { ok: false, error: "Could not place the order. Please try again or call us." };
  }
}
