import "server-only";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { matchName, type Named } from "@/lib/ai/match";
import type { OfficeChange } from "@/lib/ai/office-changes";
import type { Session } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import { businessDate } from "@/lib/domain/dates";
import { formatPKR } from "@/lib/domain/money";
import { SOCIALS } from "@/lib/domain/social";
import { McpToolError } from "../types";
import type { Prepared } from "./index";

/** CLIENT-SPECIFIC. Changes the assistant in the admin panel does not have. Each names what is there now and what it becomes. */
type Office = { kind: OfficeChange["kind"]; title: string; description: string; input: z.ZodObject; prepare: (session: Session, input: never) => Promise<Prepared> };
const office = <S extends z.ZodObject>(kind: Office["kind"], title: string, description: string, input: S, prepare: (session: Session, a: z.output<S>) => Promise<Prepared>): Office => ({ kind, title, description, input, prepare: prepare as unknown as Office["prepare"] });

const bad = (m: string) => new McpToolError(m);
const pick = <T extends Named>(what: string, name: string, list: T[]): T => {
  const m = matchName(name, list);
  if (m.hit) return m.hit;
  throw bad(m.close?.length ? `"${name}" is not clear. Did they mean: ${m.close.join(", ")}? Ask the person.` : `No ${what} is called "${name}".`);
};
const day = z.iso.date(), hm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM"), rupees = z.number().positive().max(100_000_000).describe("Rupees");
const money = (r: number) => formatPKR(Math.round(r * 100));
const notLater = (d: string) => { if (d > businessDate()) throw bad("That date is in the future."); };
/** Active people of this branch. Never their PIN, password or ID card. */
const person = async (session: Session, name: string) => pick("active staff member of this branch", name, await (await getDb()).select({ id: s.staff.id, name: s.staff.fullName }).from(s.staff)
  .innerJoin(s.staffBranches, eq(s.staffBranches.staffId, s.staff.id)).where(and(eq(s.staffBranches.branchId, session.branchId), eq(s.staff.isActive, true))));
const customer = async (id: string) => {
  const [c] = await (await getDb()).select({ id: s.customers.id, name: s.customers.name, points: s.customers.loyaltyPoints }).from(s.customers).where(eq(s.customers.id, id));
  if (!c) throw new McpToolError("No customer with that id. Take it from list_customers.", "not_found");
  return { ...c, name: c.name ?? "Customer without a name" };
};
const settings = async () => { const [b] = await (await getDb()).select({ v: s.business.settings }).from(s.business).limit(1); return (b?.v ?? {}) as Record<string, unknown>; };
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const METHODS = ["cash", "card", "jazzcash", "easypaisa", "raast", "bank_transfer", "credit_account", "voucher"] as const;
const pkTime = (d: Date | null) => (d ? new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Karachi", hour: "2-digit", minute: "2-digit", hour12: false }).format(d) : undefined);

export const officeTools: Office[] = [
  office("expense_delete", "Prepare: delete an expense", "Deletes one expense that was entered wrongly. Take the id from list_expenses.", z.object({ id: z.uuid() }), async (session, a) => {
    const [e] = await (await getDb()).select({ e: s.expenses, category: s.expenseCategories.name }).from(s.expenses).innerJoin(s.expenseCategories, eq(s.expenseCategories.id, s.expenses.categoryId)).where(and(eq(s.expenses.id, a.id), eq(s.expenses.branchId, session.branchId)));
    if (!e) throw new McpToolError("No expense with that id in this branch.", "not_found");
    return { change: { kind: "expense_delete", expenseId: a.id }, title: "DELETE expense", lines: [`${e.category}, ${formatPKR(e.e.amount)} on ${e.e.expenseDate}`, ...(e.e.description ? [e.e.description] : [])], warnings: ["The expense is deleted for good. A copy of its values stays in the activity log."] };
  }),
  office("expense_category", "Prepare: new expense category", "Adds a category for expenses.", z.object({ name: z.string().trim().min(1).max(40) }), async (_, a) => {
    const have = await (await getDb()).select({ n: s.expenseCategories.name }).from(s.expenseCategories);
    if (have.some((x) => x.n.toLowerCase() === a.name.toLowerCase())) throw bad("This category exists already.");
    return { change: { kind: "expense_category", name: a.name }, title: "New expense category", lines: [a.name] };
  }),
  office("bank_deposit", "Prepare: bank deposit (record)", "Writes down cash that was already taken to the bank. It moves no money.", z.object({ date: day, amount: rupees, bank: z.string().trim().max(60).optional(), reference: z.string().trim().max(60).optional() }), async (_, a) => {
    notLater(a.date);
    return { change: { kind: "bank_deposit", date: a.date, amountRupees: a.amount, bankName: a.bank, reference: a.reference }, title: "Bank deposit", lines: [`${money(a.amount)} on ${a.date}${a.bank ? `, ${a.bank}` : ""}`, ...(a.reference ? [`Reference: ${a.reference}`] : [])] };
  }),
  office("supplier_save", "Prepare: supplier", "Adds a supplier, or changes the name, phone or address of one.", z.object({ existing: z.string().trim().min(1).optional().describe("Present name, to change a supplier. Leave out for a new one."), name: z.string().trim().min(1).max(80).optional(), phone: z.string().trim().max(30).optional(), address: z.string().trim().max(200).optional() }), async (_, a) => {
    const all = await (await getDb()).select().from(s.suppliers);
    const old = a.existing ? pick("supplier", a.existing, all) : undefined, name = a.name ?? old?.name;
    if (!name) throw bad("Give the name of the new supplier.");
    if (all.some((x) => x.id !== old?.id && x.name.toLowerCase() === name.toLowerCase())) throw bad(`There is already a supplier called ${name}.`);
    if (old && !a.name && a.phone === undefined && a.address === undefined) throw bad("Say what should change: name, phone or address.");
    return {
      change: { kind: "supplier_save", id: old?.id, name, phone: a.phone ?? old?.phone ?? undefined, address: a.address ?? old?.address ?? undefined, isImporter: old?.isImporter ?? false },
      title: old ? `Change supplier ${old.name}` : "New supplier", lines: [...(name !== old?.name ? [`Name: ${name}`] : []), ...(a.phone !== undefined ? [`Phone: ${a.phone || "(empty)"}`] : []), ...(a.address !== undefined ? [`Address: ${a.address || "(empty)"}`] : [])],
    };
  }),
  office("customer_new", "Prepare: new customer", "Adds a customer.", z.object({ name: z.string().trim().min(1).max(80), phone: z.string().trim().min(7).max(30), note: z.string().trim().max(500).optional() }), async (_, a) => (
    { change: { kind: "customer_new", name: a.name, phone: a.phone, notes: a.note }, title: "New customer", lines: [`${a.name}, ${a.phone}`, ...(a.note ? [`Note: ${a.note}`] : [])] })),
  office("customer_note", "Prepare: note on a customer", "Sets the note the till shows when this customer orders, in place of the present one. Take the id from list_customers.", z.object({ customer_id: z.uuid(), note: z.string().trim().max(500).describe("Empty = remove the note") }), async (_, a) => {
    const c = await customer(a.customer_id);
    return { change: { kind: "customer_note", customerId: c.id, note: a.note }, title: `Note on customer ${c.name}`, lines: [a.note || "(note removed)"], warnings: ["A note that is there now is replaced."] };
  }),
  office("customer_points", "Prepare: loyalty points", "Adds or takes away loyalty points of a customer. Take the id from list_customers.", z.object({ customer_id: z.uuid(), points: z.number().int().min(-1_000_000).max(1_000_000).refine((n) => n !== 0, "Not 0").describe("Negative takes points away"), reason: z.string().trim().min(3).max(120) }), async (_, a) => {
    const c = await customer(a.customer_id);
    if (c.points + a.points < 0) throw bad(`${c.name} has only ${c.points} points.`);
    return { change: { kind: "customer_points", customerId: c.id, points: a.points, reason: a.reason }, title: `Points of customer ${c.name}`, lines: [`${c.points} → ${c.points + a.points}`, `Reason: ${a.reason}`] };
  }),
  office("attendance_edit", "Prepare: attendance", "Adds or corrects the attendance of one person on one day. Times that are left out stay as they are.", z.object({ staff: z.string().trim().min(1).describe("Name"), date: day, status: z.enum(["present", "late", "absent", "leave"]), clock_in: hm.optional(), clock_out: hm.optional(), note: z.string().trim().max(120).optional() }), async (session, a) => {
    notLater(a.date);
    const p = await person(session, a.staff), there = await (await getDb()).select().from(s.attendance).where(and(eq(s.attendance.staffId, p.id), eq(s.attendance.branchId, session.branchId), eq(s.attendance.workDate, a.date)));
    if (there.length > 1) throw bad(`${p.name} has ${there.length} entries on ${a.date}. Correct them on the Attendance page.`);
    const old = there[0], here = a.status === "present" || a.status === "late";
    const clockIn = here ? (a.clock_in ?? pkTime(old?.clockIn ?? null)) : undefined, clockOut = here ? (a.clock_out ?? pkTime(old?.clockOut ?? null)) : undefined;
    if (clockIn && clockOut && clockOut <= clockIn) throw bad("The end must be after the start. A shift over midnight is entered on the Attendance page.");
    const text = (st: string, i?: string, o?: string) => `${st}${i ? ` ${i}` : ""}${o ? `–${o}` : ""}`;
    return { change: { kind: "attendance_edit", id: old?.id, staffId: p.id, date: a.date, status: a.status, clockIn, clockOut, note: a.note ?? old?.note ?? undefined }, title: `Attendance of ${p.name}, ${a.date}`, lines: [`${old ? text(old.status, pkTime(old.clockIn), pkTime(old.clockOut)) : "no entry"} → ${text(a.status, clockIn, clockOut)}`, ...(a.note ? [`Note: ${a.note}`] : [])] };
  }),
  office("staff_schedule", "Prepare: weekly schedule", "Sets the weekly working times of one person in this branch: the WHOLE week. Days that are not listed become free.", z.object({ staff: z.string().trim().min(1).describe("Name"), days: z.array(z.object({ day: z.enum(DAYS as [string, ...string[]]), start: hm, end: hm })).max(7) }), async (session, a) => {
    const p = await person(session, a.staff);
    if (new Set(a.days.map((d) => d.day)).size !== a.days.length) throw bad("Each day only once.");
    if (a.days.some((d) => d.end <= d.start)) throw bad("The end must be after the start.");
    return { change: { kind: "staff_schedule", staffId: p.id, days: a.days.map((d) => ({ weekday: DAYS.indexOf(d.day), start: d.start, end: d.end })) }, title: `Weekly schedule of ${p.name}`, lines: a.days.length ? a.days.map((d) => `${d.day} ${d.start}–${d.end}`) : ["No working days"], warnings: ["The present schedule is replaced."] };
  }),
  office("payroll_entry", "Prepare: advance, deduction or bonus", "Writes down an advance, a deduction or a bonus for the salary of one month. It moves no money.", z.object({ staff: z.string().trim().min(1).describe("Name"), type: z.enum(["advance", "deduction", "bonus"]), amount: rupees, month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).describe("YYYY-MM"), note: z.string().trim().max(120).optional() }), async (session, a) => {
    const p = await person(session, a.staff);
    return { change: { kind: "payroll_entry", staffId: p.id, entry: a.type, amountRupees: a.amount, month: a.month, note: a.note }, title: `Salary of ${p.name}, ${a.month}`, lines: [`${a.type}: ${money(a.amount)}`, ...(a.note ? [`Note: ${a.note}`] : [])] };
  }),
  office("payment_method", "Prepare: payment method on or off", "Switches a way to pay on or off at the till.", z.object({ method: z.enum(METHODS), enabled: z.boolean() }), async (_, a) => (
    { change: { kind: "payment_method", ...a }, title: "Payment method", lines: [`${a.method}: ${a.enabled ? "ON" : "OFF"}`], warnings: a.enabled ? [] : ["The till can no longer take this payment."] })),
  office("receipt_text", "Prepare: text on the receipt", "Changes the text at the top or bottom of the receipt. Say only what changes.", z.object({ header: z.string().trim().max(120).optional(), footer: z.string().trim().max(160).optional(), footer_urdu: z.string().trim().max(160).optional() }), async (_, a) => {
    if (a.header === undefined && a.footer === undefined && a.footer_urdu === undefined) throw bad("Say which text should change.");
    const b = await settings(), now = (k: string) => String(b[k] ?? "");
    const lines = ([["Top", a.header, "receiptHeader"], ["Bottom", a.footer, "receiptFooter"], ["Bottom (Urdu)", a.footer_urdu, "receiptFooterUr"]] as const).flatMap(([label, to, key]) => (to === undefined ? [] : [`${label}: ${now(key) || "(empty)"} → ${to || "(empty)"}`]));
    return { change: { kind: "receipt_text", header: a.header ?? now("receiptHeader"), footer: a.footer ?? now("receiptFooter"), footerUr: a.footer_urdu ?? now("receiptFooterUr") }, title: "Text on the receipt", lines };
  }),
  office("social_links", "Prepare: social media links", "Changes the social media links on the website. Say only what changes; empty removes a link.", z.object(Object.fromEntries(SOCIALS.map((n) => [n.key, z.string().trim().max(300).optional().describe(`${n.name} page`)])) as Record<string, z.ZodOptional<z.ZodString>>), async (_, a) => {
    const now = ((await settings()).websiteSocial ?? {}) as Record<string, string>, set = Object.entries(a).filter((x): x is [string, string] => typeof x[1] === "string");
    if (!set.length) throw bad("Say which link should change.");
    return { change: { kind: "social_links", links: { ...now, ...Object.fromEntries(set) } }, title: "Social media links on the website", lines: set.map(([k, v]) => `${k}: ${now[k] || "(empty)"} → ${v || "(empty)"}`) };
  }),
  office("loyalty_rules", "Prepare: loyalty rules", "Changes how loyalty points are earned and used. Say only what changes.", z.object({ points_per_100_rupees: z.number().min(0).max(100).optional(), rupees_per_point: z.number().min(0.01).max(1000).optional(), least_points_to_use: z.number().int().min(0).max(100_000).optional(), active: z.boolean().optional() }), async (_, a) => {
    const [r] = await (await getDb()).select().from(s.loyaltyRules).limit(1);
    const now = { earnPer100: Number(r?.earnPerRupee ?? 0) * 100, pointValueRupees: (r?.pointValuePaisa ?? 100) / 100, minRedeem: r?.minRedeemPoints ?? 0, active: r?.isActive ?? false };
    const to = { earnPer100: a.points_per_100_rupees ?? now.earnPer100, pointValueRupees: a.rupees_per_point ?? now.pointValueRupees, minRedeem: a.least_points_to_use ?? now.minRedeem, active: a.active ?? now.active };
    const lines = ([["Points per Rs 100", "earnPer100"], ["Rupees per point", "pointValueRupees"], ["Least points to use", "minRedeem"], ["On", "active"]] as const).flatMap(([l, k]) => (now[k] === to[k] ? [] : [`${l}: ${now[k]} → ${to[k]}`]));
    if (!lines.length) throw bad("Nothing would change.");
    return { change: { kind: "loyalty_rules", ...to }, title: "Loyalty rules", lines };
  }),
];
