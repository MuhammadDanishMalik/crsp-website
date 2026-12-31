import { randomUUID as uuid } from "node:crypto";
import type { Db } from "@/lib/db/client";
import * as s from "@/lib/db/schema";

/** For the tests: one full set of records of a business, every name starting with `mark`, and private values that must never come out. */
export const PRIVATE = {
  passwordHash: "$2b$10$PRIVATEpasswordhash", pinHash: "$2b$10$PRIVATEpinhash", cnic: "35202-9876543-1", staffPhone: "0301-5550001", email: "private@mail.test",
  customerPhone: "0302-5550002", customerNote: "PRIVATE customer note", address: "PRIVATE street 5", orderNote: "PRIVATE order note", card4: "PRIV-4242", approval: "PRIVATE-approval", payload: "PRIVATE-payload",
  reference: "PRIVATE-reference", supplierPhone: "0303-5550003", before: "PRIVATE-before", ip: "10.9.8.7", typedPhone: "0304 5550004", deviceKey: "PRIVATE-device",
};

export async function addRecords(db: Db, o: { mark: string; day: string; businessId?: string; branchId?: string; total?: number }) {
  const m = o.mark, at = new Date(`${o.day}T14:00:00+05:00`), total = o.total ?? 1000_00, by = { createdAt: at };
  const businessId = o.businessId ?? (await db.insert(s.business).values({ name: `${m} business` }).returning())[0].id;
  const branch = o.branchId ?? (await db.insert(s.branches).values({ businessId, code: `${m}1`, name: `${m} branch`, address: PRIVATE.address }).returning())[0].id;
  const [role] = await db.insert(s.roles).values({ businessId, key: `${m}-role`, name: `${m} role` }).returning();
  const [person] = await db.insert(s.staff).values({ businessId, roleId: role.id, fullName: `${m} person`, cnic: PRIVATE.cnic, phone: PRIVATE.staffPhone, email: `${m}${PRIVATE.email}`.toLowerCase(), passwordHash: PRIVATE.passwordHash, pinHash: PRIVATE.pinHash, salaryAmount: 77_777_00 }).returning();
  await db.insert(s.staffBranches).values({ staffId: person.id, branchId: branch });
  const [till] = await db.insert(s.terminals).values({ branchId: branch, name: `${m} till`, deviceKeyHash: PRIVATE.deviceKey }).returning();
  const [cat] = await db.insert(s.categories).values({ businessId, name: `${m} category` }).returning();
  const [item] = await db.insert(s.menuItems).values({ businessId, categoryId: cat.id, name: `${m} product`, basePrice: 500_00 }).returning();
  await db.insert(s.itemSizes).values({ itemId: item.id, name: `${m} size` });
  await db.insert(s.branchMenuItems).values({ branchId: branch, itemId: item.id, price: 550_00 });
  const [unit] = await db.select().from(s.units).limit(1);
  const [ing] = await db.insert(s.ingredients).values({ businessId, name: `${m} ingredient`, baseUnitId: unit.id, avgCost: 10_00 }).returning();
  await db.insert(s.recipes).values({ itemId: item.id, ingredientId: ing.id, quantity: "2", unitId: unit.id });
  await db.insert(s.ingredientStock).values({ branchId: branch, ingredientId: ing.id, quantity: "5", reorderLevel: "9" });
  await db.insert(s.stockBatches).values({ branchId: branch, ingredientId: ing.id, batchNo: `${m} batch`, quantityRemaining: "5" });
  await db.insert(s.stockMovements).values({ branchId: branch, ingredientId: ing.id, type: "sale", quantity: "-1", createdBy: person.id, note: PRIVATE.orderNote, ...by });
  const [cust] = await db.insert(s.customers).values({ businessId, name: `${m} customer ${PRIVATE.typedPhone}`, phone: `${m}${PRIVATE.customerPhone}`, notes: PRIVATE.customerNote }).returning();
  const [shift] = await db.insert(s.shifts).values({ branchId: branch, terminalId: till.id, staffId: person.id, status: "closed", openedAt: at, closedAt: at, expectedCash: 5000_00, countedCash: 4900_00, overShort: -100_00, closeNote: PRIVATE.orderNote }).returning();
  await db.insert(s.cashMovements).values({ shiftId: shift.id, branchId: branch, type: "cash_out", amount: 50_00, reason: PRIVATE.orderNote, createdBy: person.id });
  const [zone] = await db.insert(s.deliveryZones).values({ branchId: branch, name: `${m} zone`, charge: 100_00 }).returning();
  const order = (more: Partial<typeof s.orders.$inferInsert>) => ({ id: uuid(), branchId: branch, terminalId: till.id, shiftId: shift.id, businessDate: o.day, orderNo: `${m}-1`, type: "delivery" as const, status: "completed" as const, customerId: cust.id, customerName: `${m} guest ${PRIVATE.typedPhone}`,
    deliveryAddress: PRIVATE.address, deliveryZoneId: zone.id, subtotal: total - 160_00, taxTotal: 160_00, total, amountPaid: total, note: PRIVATE.orderNote, createdBy: person.id, ...by, ...more });
  const [sale] = await db.insert(s.orders).values(order({})).returning();
  await db.insert(s.orders).values([order({ orderNo: `${m}-V`, status: "voided", voidedBy: person.id, voidReason: `${m} reason` }), order({ orderNo: `${m}-H`, status: "held" })]);
  const [line] = await db.insert(s.orderItems).values({ orderId: sale.id, itemId: item.id, nameSnapshot: `${m} product`, unitPrice: total - 160_00, lineTotal: total - 160_00, costSnapshot: 300_00, note: PRIVATE.orderNote }).returning();
  await db.insert(s.orderItemModifiers).values({ orderItemId: line.id, nameSnapshot: `${m} extra` });
  await db.insert(s.payments).values({ orderId: sale.id, branchId: branch, method: "card", status: "confirmed", amount: total, cardLast4: PRIVATE.card4, approvalCode: PRIVATE.approval, referenceNo: PRIVATE.reference, providerPayload: { x: PRIVATE.payload }, createdBy: person.id, ...by });
  await db.insert(s.refunds).values({ orderId: sale.id, branchId: branch, amount: 20_00, reasonCode: `${m} refund`, note: PRIVATE.orderNote, requestedBy: person.id, ...by });
  await db.insert(s.deliveries).values({ orderId: sale.id, branchId: branch, riderId: person.id, status: "delivered", assignedAt: at, deliveredAt: new Date(+at + 30 * 60_000) });
  const [sup] = await db.insert(s.suppliers).values({ businessId, name: `${m} supplier`, phone: PRIVATE.supplierPhone, address: PRIVATE.address, balance: 900_00 }).returning();
  const [po] = await db.insert(s.purchaseOrders).values({ branchId: branch, supplierId: sup.id, poNo: `${m}-PO`, status: "received", total: 400_00, note: PRIVATE.orderNote, createdBy: person.id, ...by }).returning();
  await db.insert(s.purchaseOrderLines).values({ poId: po.id, ingredientId: ing.id, quantity: "4", receivedQty: "4", unitCost: 100_00 });
  await db.insert(s.supplierPayments).values({ supplierId: sup.id, branchId: branch, amount: 100_00, method: "cash", reference: PRIVATE.reference, createdBy: person.id, ...by });
  const [ec] = await db.insert(s.expenseCategories).values({ businessId, name: `${m} costs` }).returning();
  await db.insert(s.expenses).values({ branchId: branch, categoryId: ec.id, expenseDate: o.day, amount: 70_00, description: `${m} gas ${PRIVATE.typedPhone}`, createdBy: person.id });
  await db.insert(s.attendance).values({ branchId: branch, staffId: person.id, workDate: o.day, minutesWorked: 480, note: PRIVATE.orderNote });
  await db.insert(s.auditLogs).values({ businessId, branchId: branch, actorId: person.id, action: `${m}.did`, entity: "order", before: { x: PRIVATE.before }, after: { x: PRIVATE.before }, reason: PRIVATE.orderNote, ip: PRIVATE.ip, ...by });
  return { businessId, branch, roleId: role.id, person: person.id, order: sale.id, customer: cust.id, product: item.id, ingredient: ing.id, supplier: sup.id, purchase: po.id, category: cat.id, shift: shift.id };
}
