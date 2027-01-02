import "server-only";
import { and, asc, between, count, desc, eq, gte, ilike, inArray, isNotNull, lte, ne, notInArray, or, sql } from "drizzle-orm";
import type { Session } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import { formatPKR } from "@/lib/domain/money";
import { loadDayEnd } from "@/lib/queries/accounts";
import { deliveryConfig, websiteOrderStatus } from "@/lib/queries/menu";
import { loadDeliveries, loadRiderCash } from "@/lib/queries/delivery";
import { loadPayroll } from "@/lib/queries/people";
import { endOf, startOf } from "./facts";

/**
 * The rest of the admin pages, for reading. Same rules as the pages: each tool asks for the page's permission, and money is left out for a login without it.
 * Never read here, so they cannot reach the AI company: passwords, PINs, CNIC, keys and payment set-up. Phone numbers go out as their last 3 digits.
 */
const n = (v: unknown) => Number(v ?? 0);
const money = (p: number) => formatPKR(p);
export const maskPhone = (p: string | null | undefined) => { const d = (p ?? "").replace(/\D/g, ""); return d.length > 3 ? `…${d.slice(-3)}` : ""; };
/** Phone numbers typed inside notes and names. */
export const maskText = (t: string | null | undefined) => (t ?? "").replace(/\+?\d[\d\s-]{7,}\d/g, (m) => maskPhone(m));
const clock = (d: Date | null) => (d ? new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Karachi", hour: "2-digit", minute: "2-digit" }).format(d) : undefined);
const like = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export async function customers(session: Session, a: { search?: string; sort?: "orders" | "spend" | "recent" }) {
  const db = await getDb(), rs = session.can("money.view"), q = a.search?.trim(), digits = q?.replace(/\D/g, "") ?? "";
  const o = db.select({ id: s.orders.customerId, orders: sql<number>`count(*)`.as("orders_n"), spend: sql<number>`sum(${s.orders.total})`.as("spend_n"), last: sql<string>`max(${s.orders.businessDate})`.as("last_d") }).from(s.orders).where(and(isNotNull(s.orders.customerId), notInArray(s.orders.status, ["voided", "refunded", "held"]))).groupBy(s.orders.customerId).as("o");
  const order = a.sort === "recent" ? sql`${o.last} desc nulls last` : a.sort === "spend" && rs ? sql`${o.spend} desc nulls last` : sql`${o.orders} desc nulls last`;
  const [[all], rows] = await Promise.all([
    db.select({ total: count(), ordered: sql`count(*) filter (where ${o.orders} >= 1)`, repeat: sql`count(*) filter (where ${o.orders} >= 2)` }).from(s.customers).leftJoin(o, eq(o.id, s.customers.id)),
    db.select({ name: s.customers.name, phone: s.customers.phone, notes: s.customers.notes, points: s.customers.loyaltyPoints, corporate: s.customers.isCorporate, since: s.customers.createdAt, orders: o.orders, spend: o.spend, last: o.last }).from(s.customers).leftJoin(o, eq(o.id, s.customers.id))
      .where(q ? or(ilike(s.customers.name, like(q)), digits.length >= 3 ? ilike(s.customers.phone, like(digits)) : undefined) : undefined).orderBy(order).limit(40),
  ]);
  const list = rows.map((c) => ({ name: maskText(c.name) || "(no name)", phone: maskPhone(c.phone), orders: n(c.orders), spent: rs ? n(c.spend) : 0, lastOrder: c.last ? String(c.last).slice(0, 10) : undefined, points: c.points || undefined, corporate: c.corporate || undefined, notes: maskText(c.notes) || undefined }));
  return { total: n(all.total), ordered: n(all.ordered), repeat: n(all.repeat), money: rs, list };
}

export async function orderList(session: Session, a: { from: string; to: string; orderNo?: string; customer?: string; item?: string; status?: string }) {
  const db = await getDb(), rs = session.can("money.view");
  const where = and(eq(s.orders.branchId, session.branchId), a.orderNo ? ilike(s.orders.orderNo, like(a.orderNo.trim())) : between(s.orders.businessDate, a.from, a.to), a.status ? sql`${s.orders.status}::text = ${a.status}` : undefined,
    a.customer ? or(ilike(s.orders.customerName, like(a.customer)), ilike(s.customers.name, like(a.customer))) : undefined, a.item ? sql`exists (select 1 from ${s.orderItems} where ${s.orderItems.orderId} = ${s.orders.id} and ${s.orderItems.nameSnapshot} ilike ${like(a.item)})` : undefined);
  const base = () => db.select({ id: s.orders.id, no: s.orders.orderNo, date: s.orders.businessDate, at: s.orders.createdAt, type: s.orders.type, status: s.orders.status, total: s.orders.total, discount: s.orders.discountTotal, name: s.orders.customerName, known: s.customers.name, cashier: s.staff.fullName, voidReason: s.orders.voidReason, voidedBy: sql<string | null>`(select x.full_name from staff x where x.id = ${s.orders.voidedBy})` }).from(s.orders).leftJoin(s.customers, eq(s.customers.id, s.orders.customerId)).leftJoin(s.staff, eq(s.staff.id, s.orders.createdBy));
  const [[all], rows] = await Promise.all([db.select({ c: count() }).from(s.orders).leftJoin(s.customers, eq(s.customers.id, s.orders.customerId)).where(where), base().where(where).orderBy(desc(s.orders.createdAt)).limit(40)]);
  const ids = rows.map((r) => r.id);
  const [items, pays] = ids.length ? await Promise.all([
    db.select({ o: s.orderItems.orderId, name: s.orderItems.nameSnapshot, q: s.orderItems.quantity, off: s.orderItems.isVoided }).from(s.orderItems).where(inArray(s.orderItems.orderId, ids)),
    db.select({ o: s.payments.orderId, m: s.payments.method }).from(s.payments).where(inArray(s.payments.orderId, ids)),
  ]) : [[], []];
  return { from: a.orderNo ? undefined : a.from, to: a.orderNo ? undefined : a.to, found: n(all.c), shown: rows.length, orders: rows.map((r) => ({ no: r.no, date: r.date, time: clock(r.at), type: r.type, status: r.status, total: rs ? money(r.total) : undefined, discount: rs && r.discount ? money(r.discount) : undefined, items: items.filter((i) => i.o === r.id && !i.off).map((i) => `${i.q}× ${i.name}`).join(", "), paidBy: [...new Set(pays.filter((p) => p.o === r.id).map((p) => p.m))].join(", ") || undefined, customer: maskText(r.known || r.name) || undefined, punchedBy: r.cashier ?? undefined, cancelledBy: r.status === "voided" ? r.voidedBy ?? "not recorded" : undefined, voidReason: r.voidReason ?? undefined })) };
}

/** People of this shop. The money login itself is hidden from a login without money rights, as on the Staff page. */
async function people(session: Session) {
  const db = await getDb();
  const [rows, grants] = await Promise.all([
    db.select({ id: s.staff.id, name: s.staff.fullName, role: s.roles.name, roleId: s.staff.roleId, active: s.staff.isActive, hired: s.staff.hireDate, salaryType: s.staff.salaryType, salary: s.staff.salaryAmount }).from(s.staff).innerJoin(s.staffBranches, eq(s.staffBranches.staffId, s.staff.id)).innerJoin(s.roles, eq(s.roles.id, s.staff.roleId)).where(eq(s.staffBranches.branchId, session.branchId)).orderBy(asc(s.staff.fullName)),
    db.select({ id: s.rolePermissions.roleId }).from(s.rolePermissions).where(eq(s.rolePermissions.permission, "money.view")),
  ]);
  return session.can("money.view") ? rows : rows.filter((r) => !grants.some((g) => g.id === r.roleId));
}
export async function staffList(session: Session) {
  const pay = session.can("staff.salary_view");
  return (await people(session)).map((p) => ({ name: p.name, role: p.role, active: p.active, hired: p.hired ?? undefined, salary: pay ? `${money(p.salary)} ${p.salaryType}` : undefined }));
}
const WEEK = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export async function attendance(session: Session, from: string, to: string) {
  const db = await getDb(), b = session.branchId;
  const [staff, rows, plan] = await Promise.all([people(session), db.select().from(s.attendance).where(and(eq(s.attendance.branchId, b), between(s.attendance.workDate, from, to))).limit(5000), db.select().from(s.shiftSchedules).where(eq(s.shiftSchedules.branchId, b))]);
  return { from, to, staff: staff.filter((p) => p.active).map((p) => {
    const mine = rows.filter((r) => r.staffId === p.id), of = (x: string) => mine.filter((r) => r.status === x).length;
    return { name: p.name, role: p.role, present: of("present"), late: of("late"), absent: of("absent"), leave: of("leave"), hours: Math.round(mine.reduce((x, r) => x + (r.minutesWorked ?? 0), 0) / 6) / 10, records: from === to ? mine.map((r) => ({ status: r.status, in: clock(r.clockIn), out: clock(r.clockOut), note: r.note ?? undefined })) : undefined, schedule: plan.filter((x) => x.staffId === p.id).map((x) => `${WEEK[x.weekday]} ${String(x.startsAt).slice(0, 5)}–${String(x.endsAt).slice(0, 5)}`).join(", ") || undefined };
  }) };
}
export async function payroll(session: Session, month: string) {
  const rows = await loadPayroll(session.branchId, month), sum = (k: "gross" | "net") => money(rows.reduce((x, r) => x + r[k], 0));
  return { month, totalBeforeCuts: sum("gross"), totalToPay: sum("net"), staff: rows.map((r) => ({ name: r.name, role: r.role, salary: `${money(r.salaryAmount)} ${r.salaryType}`, daysWorked: r.daysWorked, late: r.lateCount, absent: r.absentCount, advances: money(r.advances), deductions: money(r.deductions), bonuses: money(r.bonuses ?? 0), toPay: money(r.net) })) };
}

export async function expenses(session: Session, from: string, to: string) {
  const db = await getDb(), where = and(eq(s.expenses.branchId, session.branchId), between(s.expenses.expenseDate, from, to));
  const [cats, rows] = await Promise.all([
    db.select({ name: s.expenseCategories.name, times: count(), amount: sql`sum(${s.expenses.amount})` }).from(s.expenses).innerJoin(s.expenseCategories, eq(s.expenseCategories.id, s.expenses.categoryId)).where(where).groupBy(s.expenseCategories.name).orderBy(desc(sql`sum(${s.expenses.amount})`)),
    db.select({ date: s.expenses.expenseDate, category: s.expenseCategories.name, amount: s.expenses.amount, from: s.expenses.paymentSource, what: s.expenses.description, photo: s.expenses.receiptUrl, by: s.staff.fullName }).from(s.expenses).innerJoin(s.expenseCategories, eq(s.expenseCategories.id, s.expenses.categoryId)).leftJoin(s.staff, eq(s.staff.id, s.expenses.createdBy)).where(where).orderBy(desc(s.expenses.expenseDate)).limit(60),
  ]);
  return { from, to, total: money(cats.reduce((x, c) => x + n(c.amount), 0)), entries: cats.reduce((x, c) => x + n(c.times), 0), byCategory: cats.map((c) => ({ category: c.name, times: n(c.times), amount: money(n(c.amount)) })), list: rows.map((r) => ({ date: r.date, category: r.category, amount: money(r.amount), paidFrom: r.from, description: maskText(r.what) || undefined, receiptPhoto: !!r.photo, enteredBy: r.by ?? undefined })) };
}
export async function purchases(session: Session, from: string, to: string) {
  const db = await getDb(), b = session.branchId;
  const [bills, pays] = await Promise.all([
    db.select({ id: s.purchaseOrders.id, no: s.purchaseOrders.poNo, supplier: s.suppliers.name, status: s.purchaseOrders.status, total: s.purchaseOrders.total, at: s.purchaseOrders.createdAt, note: s.purchaseOrders.note }).from(s.purchaseOrders).innerJoin(s.suppliers, eq(s.suppliers.id, s.purchaseOrders.supplierId)).where(and(eq(s.purchaseOrders.branchId, b), gte(s.purchaseOrders.createdAt, startOf(from)), lte(s.purchaseOrders.createdAt, endOf(to)))).orderBy(desc(s.purchaseOrders.createdAt)).limit(40),
    db.select({ supplier: s.suppliers.name, amount: s.supplierPayments.amount, method: s.supplierPayments.method, at: s.supplierPayments.createdAt }).from(s.supplierPayments).innerJoin(s.suppliers, eq(s.suppliers.id, s.supplierPayments.supplierId)).where(and(eq(s.supplierPayments.branchId, b), gte(s.supplierPayments.createdAt, startOf(from)), lte(s.supplierPayments.createdAt, endOf(to)))).orderBy(desc(s.supplierPayments.createdAt)).limit(40),
  ]);
  const lines = bills.length ? await db.select({ po: s.purchaseOrderLines.poId, name: s.ingredients.name, q: s.purchaseOrderLines.quantity, unit: s.units.code, each: s.purchaseOrderLines.unitCost }).from(s.purchaseOrderLines).innerJoin(s.ingredients, eq(s.ingredients.id, s.purchaseOrderLines.ingredientId)).innerJoin(s.units, eq(s.units.id, s.ingredients.baseUnitId)).where(inArray(s.purchaseOrderLines.poId, bills.map((x) => x.id))) : [];
  const day = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "Asia/Karachi" });
  return { from, to, bills: bills.map((x) => ({ no: x.no, date: day(x.at), supplier: x.supplier, status: x.status, total: money(x.total), lines: lines.filter((l) => l.po === x.id).map((l) => `${l.name} ${n(l.q)} ${l.unit} at ${money(l.each)}`).join("; "), note: maskText(x.note) || undefined })), paidToSuppliers: pays.map((p) => ({ date: day(p.at), supplier: p.supplier, amount: money(p.amount), method: p.method })) };
}
export async function dayEnd(session: Session, date: string) {
  const db = await getDb();
  const [d, shifts] = await Promise.all([loadDayEnd(session.branchId, date), db.select({ cashier: s.staff.fullName, opened: s.shifts.openedAt, closed: s.shifts.closedAt, status: s.shifts.status, start: s.shifts.openingFloat, counted: s.shifts.countedCash, expected: s.shifts.expectedCash, over: s.shifts.overShort }).from(s.shifts).leftJoin(s.staff, eq(s.staff.id, s.shifts.staffId)).where(and(eq(s.shifts.branchId, session.branchId), gte(s.shifts.openedAt, startOf(date)), lte(s.shifts.openedAt, endOf(date)))).limit(30)]);
  const m = (v: number | null) => (v === null ? undefined : money(v));
  return { date, receivedByMethod: Object.entries(d.byMethod).map(([method, amount]) => ({ method, amount: money(amount) })), cashSales: money(d.cashSales), cashRefunds: money(d.cashRefunds), cashExpenses: money(d.cashExpenses), cashToSuppliers: money(d.cashSuppliers), depositedInBank: money(d.deposited), cashThatShouldBeLeft: money(d.cashAvailable), shifts: shifts.map((x) => ({ cashier: x.cashier, opened: clock(x.opened), closed: clock(x.closed), status: x.status, openingCash: money(x.start), expectedCash: m(x.expected), countedCash: m(x.counted), overOrShort: m(x.over) })) };
}
export async function deliveries(session: Session) {
  const [rows, riders] = await Promise.all([loadDeliveries(session.branchId), loadRiderCash(session.branchId)]);
  return { riders: riders.map((r) => ({ name: r.name, notHandedOver: r.deliveries, cashHolding: money(r.holding) })), deliveries: rows.slice(0, 40).map((d) => ({ order: d.orderNo, status: d.status, rider: d.riderName || undefined, items: d.items, cashToCollect: money(d.cashToCollect), cashCollected: d.cashCollected === null ? undefined : money(d.cashCollected), settled: d.settled, note: maskText(d.note) || undefined })) };
}
export async function taxInvoices(session: Session) {
  const db = await getDb(), where = eq(s.taxInvoices.branchId, session.branchId);
  const [states, stuck] = await Promise.all([
    db.select({ state: s.taxInvoices.state, invoices: count() }).from(s.taxInvoices).where(where).groupBy(s.taxInvoices.state),
    db.select({ order: s.orders.orderNo, date: s.orders.businessDate, state: s.taxInvoices.state, attempts: s.taxInvoices.attempts, error: s.taxInvoices.lastError }).from(s.taxInvoices).innerJoin(s.orders, eq(s.orders.id, s.taxInvoices.orderId)).where(and(where, isNotNull(s.taxInvoices.lastError))).orderBy(desc(s.taxInvoices.createdAt)).limit(20),
  ]);
  return { states: states.map((x) => ({ state: x.state, invoices: n(x.invoices) })), withProblems: stuck.map((x) => ({ ...x, error: x.error?.slice(0, 160) })), testMode: !process.env.FBR_API_URL && !process.env.PRA_API_URL };
}

/** Settings, printers, branches and roles: each part only for a login that may open it. */
export async function setup(session: Session) {
  const db = await getDb(), b = session.branchId, can = session.can;
  const [methods, taxes, zones, delivery, terminals, loyalty, website, biz, promos, printers, stations, branches, roles, perms] = await Promise.all([
    can("settings.payment_methods") ? db.select({ method: s.paymentMethodSettings.method, on: s.paymentMethodSettings.isEnabled }).from(s.paymentMethodSettings).where(eq(s.paymentMethodSettings.branchId, b)) : undefined,
    can("settings.tax") ? db.select().from(s.taxRules) : undefined,
    can("settings.delivery_zones") ? db.select().from(s.deliveryZones).where(eq(s.deliveryZones.branchId, b)) : undefined,
    can("settings.delivery_zones") ? deliveryConfig() : undefined,
    can("settings.terminals") ? db.select({ name: s.terminals.name, active: s.terminals.isActive, seen: s.terminals.lastSeenAt }).from(s.terminals).where(eq(s.terminals.branchId, b)) : undefined,
    can("settings.loyalty") ? db.select().from(s.loyaltyRules).limit(1) : undefined,
    can("settings.business") ? websiteOrderStatus() : undefined,
    can("settings.business") ? db.select({ name: s.business.name, settings: s.business.settings }).from(s.business).limit(1) : undefined,
    can("settings.business") ? db.select().from(s.discounts).limit(40) : undefined,
    can("settings.printers") ? db.select({ name: s.printers.name, prints: s.printers.role, connection: s.printers.connection, paperMm: s.printers.paperWidthMm }).from(s.printers).where(and(eq(s.printers.branchId, b), eq(s.printers.isActive, true))) : undefined,
    can("settings.printers") ? db.select().from(s.kitchenStations).where(eq(s.kitchenStations.branchId, b)) : undefined,
    can("branch.manage") ? db.select({ name: s.branches.name, code: s.branches.code, city: s.branches.city, active: s.branches.isActive, taxAuthority: s.branches.taxAuthority }).from(s.branches) : undefined,
    can("role.manage") ? db.select().from(s.roles) : undefined, can("role.manage") ? db.select().from(s.rolePermissions) : undefined,
  ]);
  const hide = new Set(can("money.view") ? [] : perms?.filter((p) => p.permission === "money.view").map((p) => p.roleId));
  return {
    shop: biz?.[0] && { name: biz[0].name, serviceChargePercent: n((biz[0].settings as { serviceChargeBps?: number } | null)?.serviceChargeBps) / 100 }, websiteOrders: website && { open: website.open, hours: website.hours, messageWhenClosed: website.message },
    paymentMethods: methods, taxRules: taxes?.map((t) => ({ name: t.name, percent: t.rateBps / 100, active: t.isActive, includedInPrice: t.isInclusive, orderTypes: t.appliesToOrderTypes, paymentMethods: t.appliesToPaymentMethods })),
    delivery: delivery && { chargeBeyond5Km: money(delivery.farFee), shopLocationSet: delivery.confirmed }, deliveryZones: zones?.map((z) => ({ name: z.name, charge: money(z.charge), minimumOrder: money(z.minOrder), minutes: z.etaMinutes, active: z.isActive })),
    loyalty: loyalty?.[0] && { active: loyalty[0].isActive, pointsPer100Rupees: n(loyalty[0].earnPerRupee) * 100, pointWorth: money(loyalty[0].pointValuePaisa), minimumToUse: loyalty[0].minRedeemPoints },
    promoCodes: promos?.map((d) => ({ name: d.name, code: d.code, value: d.kind === "percent" ? `${d.value / 100}%` : money(d.value), used: d.usedCount, active: d.isActive })),
    tills: terminals?.map((t) => ({ name: t.name, active: t.active, lastSeen: t.seen?.toISOString().slice(0, 10) })), printers, kitchenStations: stations?.map((x) => ({ name: x.name, lateAfterMinutes: x.lateSeconds / 60 })), branches,
    roles: roles?.filter((r) => !hide.has(r.id)).map((r) => ({ name: r.name, discountLimitPercent: r.discountLimitBps / 100, allowed: r.key === "owner" ? "everything" : perms!.filter((p) => p.roleId === r.id).map((p) => p.permission).join(", ") })),
  };
}
/** Who did what. The old and new contents stay out: they can hold anything. */
export async function activity(session: Session, from: string, to: string, person?: string) {
  const db = await getDb();
  const rows = await db.select({ at: s.auditLogs.createdAt, who: s.staff.fullName, action: s.auditLogs.action, on: s.auditLogs.entity, reason: s.auditLogs.reason }).from(s.auditLogs).leftJoin(s.staff, eq(s.staff.id, s.auditLogs.actorId)).where(and(eq(s.auditLogs.branchId, session.branchId), ne(s.auditLogs.action, "ai.proposal"), gte(s.auditLogs.createdAt, startOf(from)), lte(s.auditLogs.createdAt, endOf(to)), person ? ilike(s.staff.fullName, like(person)) : undefined)).orderBy(desc(s.auditLogs.createdAt)).limit(80);
  return { from, to, entries: rows.map((r) => ({ date: r.at.toLocaleDateString("en-CA", { timeZone: "Asia/Karachi" }), time: clock(r.at), who: r.who ?? "system", action: r.action, on: r.on, reason: maskText(r.reason) || undefined })) };
}
