import "server-only";
import { z } from "zod";
import type { R } from "@/lib/actions/_guard";
import { editAttendance, saveSchedule } from "@/lib/actions/attendance";
import { adjustPoints, saveCustomer, saveCustomerNote, saveLoyaltyRules } from "@/lib/actions/customers-admin";
import { deleteExpense, saveBankDeposit, saveExpenseCategory } from "@/lib/actions/expenses";
import { saveSupplier } from "@/lib/actions/purchasing";
import { saveReceiptText, setPaymentMethodEnabled, setSocialLinks } from "@/lib/actions/settings";
import { addPayrollAdjustment } from "@/lib/actions/staff";
import type { Permission } from "@/lib/domain/permissions";

/**
 * Changes that only Claude (the MCP server, src/mcp/changes) can prepare; the assistant in the admin panel has no tool for them.
 * They go through the same proposal, decision and audit log as every other change, and each runs the page's own action.
 */
const id = z.string().uuid(), day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/), hm = z.string().regex(/^\d{2}:\d{2}$/), rupees = z.number().positive();
export const officeChanges = [
  z.object({ kind: z.literal("expense_delete"), expenseId: id }),
  z.object({ kind: z.literal("expense_category"), name: z.string().min(1).max(40) }),
  z.object({ kind: z.literal("bank_deposit"), date: day, amountRupees: rupees, bankName: z.string().max(60).optional(), reference: z.string().max(60).optional() }),
  z.object({ kind: z.literal("supplier_save"), id: id.optional(), name: z.string().min(1).max(80), phone: z.string().max(30).optional(), address: z.string().max(200).optional(), isImporter: z.boolean() }),
  z.object({ kind: z.literal("customer_new"), name: z.string().max(80), phone: z.string().max(30), notes: z.string().max(500).optional() }),
  z.object({ kind: z.literal("customer_note"), customerId: id, note: z.string().max(500) }),
  z.object({ kind: z.literal("customer_points"), customerId: id, points: z.number().int(), reason: z.string().min(3).max(120) }),
  z.object({ kind: z.literal("attendance_edit"), id: id.optional(), staffId: id, date: day, status: z.enum(["present", "late", "absent", "leave"]), clockIn: hm.optional(), clockOut: hm.optional(), note: z.string().max(120).optional() }),
  z.object({ kind: z.literal("staff_schedule"), staffId: id, days: z.array(z.object({ weekday: z.number().int().min(0).max(6), start: hm, end: hm })).max(7) }),
  z.object({ kind: z.literal("payroll_entry"), staffId: id, entry: z.enum(["advance", "deduction", "bonus"]), amountRupees: rupees, month: z.string().regex(/^\d{4}-\d{2}$/), note: z.string().max(120).optional() }),
  z.object({ kind: z.literal("payment_method"), method: z.string().max(30), enabled: z.boolean() }),
  z.object({ kind: z.literal("receipt_text"), header: z.string().max(120), footer: z.string().max(160), footerUr: z.string().max(160) }),
  z.object({ kind: z.literal("social_links"), links: z.record(z.string(), z.string().max(300)) }),
  z.object({ kind: z.literal("loyalty_rules"), earnPer100: z.number(), pointValueRupees: z.number(), minRedeem: z.number().int(), active: z.boolean() }),
] as const;
export type OfficeChange = z.infer<(typeof officeChanges)[number]>;

export const OFFICE_NEEDS: Record<OfficeChange["kind"], Permission> = {
  expense_delete: "expense.approve", expense_category: "expense.approve", bank_deposit: "bank_deposit.manage", supplier_save: "purchasing.manage",
  customer_new: "customer.manage", customer_note: "customer.manage", customer_points: "loyalty.adjust", attendance_edit: "attendance.manage", staff_schedule: "attendance.manage", payroll_entry: "attendance.manage",
  payment_method: "settings.payment_methods", receipt_text: "settings.receipt", social_links: "settings.business", loyalty_rules: "settings.loyalty",
};

function run(c: OfficeChange): Promise<R> {
  switch (c.kind) {
    case "expense_delete": return deleteExpense(c.expenseId);
    case "expense_category": return saveExpenseCategory(c.name);
    case "bank_deposit": return saveBankDeposit(c);
    case "supplier_save": return saveSupplier(c);
    case "customer_new": return saveCustomer({ name: c.name, phone: c.phone, notes: c.notes, isCorporate: false });
    case "customer_note": return saveCustomerNote(c.customerId, c.note);
    case "customer_points": return adjustPoints(c.customerId, c.points, c.reason);
    case "attendance_edit": return editAttendance(c);
    case "staff_schedule": return saveSchedule(c.staffId, c.days);
    case "payroll_entry": return addPayrollAdjustment({ staffId: c.staffId, kind: c.entry, amountRupees: c.amountRupees, month: c.month, note: c.note });
    case "payment_method": return setPaymentMethodEnabled(c.method, c.enabled);
    case "receipt_text": return saveReceiptText(c);
    case "social_links": return setSocialLinks(c.links);
    case "loyalty_rules": return saveLoyaltyRules(c);
  }
}
export async function applyOffice(c: OfficeChange): Promise<R> {
  const r = await run(c);
  return r.ok ? { ok: true, message: r.message ?? "Saved." } : r;
}
