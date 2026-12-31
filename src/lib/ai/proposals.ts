import "server-only";
import { createHash } from "node:crypto";
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { UserError, type R } from "@/lib/actions/_guard";
import { deleteExpense, saveExpense } from "@/lib/actions/expenses";
import { recordWastage, saveIngredient, saveRecipe, stockCount } from "@/lib/actions/inventory";
import { saveCategory, saveItem } from "@/lib/actions/menu";
import { createPurchase, paySupplier, saveSupplier } from "@/lib/actions/purchasing";
import { voidOrder } from "@/lib/actions/refunds";
import { recordSadqaGiven } from "@/lib/actions/sadqa";
import { setWebsiteOrdering } from "@/lib/actions/settings";
import { audit } from "@/lib/auth/audit";
import { requirePermission, type Session } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import type { Permission } from "@/lib/domain/permissions";
import { absorbIntoLaterCount, applyMovement } from "@/lib/inventory/stock";
import { publish } from "@/lib/realtime/bus";
import { startOf } from "./facts";
import { LOOK, PHOTO, PHOTO_NAME, PICKS, siteLook } from "@/lib/queries/site-look";
import { appImageOf } from "@/lib/domain/menu-images";
import { applyOffice, OFFICE_NEEDS, officeChanges } from "./office-changes";
import { touched, type Touched } from "./touched";

/**
 * The assistant never writes to the shop's data. It can only leave a PROPOSAL (a row in the audit log); a person reads the card, which
 * is built here from the checked values and not from the AI's words, and presses Approve. Only then the normal action runs, with that
 * person's own permissions. Proposals and decisions live in audit_logs, so there is a permanent trail and no database change.
 */
const id = z.string().uuid(), day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const change = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("opening_stock"), date: day, lines: z.array(z.object({ ingredientId: id, base: z.number().min(0) })).min(1) }),
  z.object({ kind: z.literal("stock_count"), lines: z.array(z.object({ ingredientId: id, qty: z.number().min(0), unitId: id })).min(1) }),
  z.object({ kind: z.literal("wastage"), ingredientId: id, qty: z.number().positive(), unitId: id, reasonCodeId: id, note: z.string().max(200) }),
  z.object({ kind: z.literal("purchase"), supplierId: id.nullable(), supplierName: z.string().min(1).max(80), billDate: day, note: z.string().max(200),
    lines: z.array(z.object({ ingredientId: id, qty: z.number().positive(), unitId: id, totalRupees: z.number().min(0), batchNo: z.string().max(40).optional(), expiry: day.optional() })).min(1) }),
  z.object({ kind: z.literal("menu_show"), itemIds: z.array(id).min(1), show: z.boolean() }),
  z.object({ kind: z.literal("menu_sold_out"), itemIds: z.array(id).min(1), soldOut: z.boolean() }),
  z.object({ kind: z.literal("sadqa_percent"), itemIds: z.array(id).min(1), percent: z.number().min(0).max(100) }),
  z.object({ kind: z.literal("menu_price"), itemId: id, oldPaisa: z.number().int(), newPaisa: z.number().int().positive() }),
  z.object({ kind: z.literal("menu_item"), name: z.string().min(1).max(80), categoryId: id, priceRupees: z.number().positive() }),
  z.object({ kind: z.literal("expense"), categoryId: id, date: day, amountRupees: z.number().positive(), source: z.enum(["cash", "bank", "card", "wallet"]), description: z.string().max(200) }),
  z.object({ kind: z.literal("menu_edit"), itemId: id, name: z.string().min(1).max(80).optional(), categoryId: id.optional() }),
  z.object({ kind: z.literal("menu_category"), name: z.string().min(1).max(40) }),
  z.object({ kind: z.literal("recipe"), items: z.array(z.object({ itemId: id, lines: z.array(z.object({ ingredientId: id, qty: z.number().positive(), unitId: id })).min(1) })).min(1) }),
  z.object({ kind: z.literal("cost_price"), lines: z.array(z.object({ ingredientId: id, paisa: z.number().int().positive() })).min(1) }),
  z.object({ kind: z.literal("ingredient"), name: z.string().min(1).max(80), unitId: id, paisa: z.number().int().min(0), reorder: z.number().min(0) }),
  z.object({ kind: z.literal("supplier_payment"), supplierId: id, amountRupees: z.number().positive(), method: z.enum(["cash", "bank", "jazzcash", "easypaisa", "cheque"]) }),
  z.object({ kind: z.literal("sadqa_given"), date: day, amountRupees: z.number().positive(), note: z.string().max(160) }),
  z.object({ kind: z.literal("website_orders"), open: z.boolean(), message: z.string().max(240), hours: z.string().max(80) }),
  z.object({ kind: z.literal("order_cancel"), orderId: id, reason: z.string().min(2).max(120) }),
  z.object({ kind: z.literal("remove_dummy"), items: z.array(z.object({ what: z.enum(["order", "expense", "supplier", "ingredient", "menu item"]), id, name: z.string().max(200) })).min(1).max(60) }),
  z.object({ kind: z.literal("website_photo"), itemId: id, file: z.string().regex(PHOTO_NAME).nullable() }),
  z.object({ kind: z.literal("website_popular"), itemIds: z.array(id).max(3) }),
  z.object({ kind: z.literal("remember"), fact: z.string().min(3).max(300) }),
  z.object({ kind: z.literal("forget"), memoryId: id }),
  z.object({ kind: z.literal("shop_notes"), name: z.string().max(120), text: z.string().max(30_000) }), // empty text = taken away
  ...officeChanges,
]);
export type Change = z.infer<typeof change>;
export type Card = { id: string; title: string; lines: string[]; warnings: string[]; /** the new photo, to look at before Approve */ image?: string };

export const NEEDS: Record<Change["kind"], Permission> = {
  ...OFFICE_NEEDS,
  opening_stock: "inventory.adjust", stock_count: "inventory.adjust", wastage: "inventory.wastage", purchase: "purchasing.manage",
  menu_show: "menu.manage", menu_sold_out: "menu.availability", sadqa_percent: "sadqa.manage", menu_price: "menu.price", menu_item: "menu.manage", expense: "expense.create",
  menu_edit: "menu.manage", menu_category: "menu.manage", recipe: "inventory.recipes", cost_price: "inventory.adjust", ingredient: "inventory.adjust", supplier_payment: "purchasing.pay_supplier", sadqa_given: "sadqa.manage", website_orders: "settings.business", order_cancel: "order.void", remove_dummy: "money.view", website_photo: "menu.manage", website_popular: "menu.manage", remember: "dashboard.view", forget: "dashboard.view", shop_notes: "settings.business",
};
const LIFE_MS = 30 * 60_000;

export async function propose(session: Session, raw: Change, card: Omit<Card, "id">): Promise<Card> {
  const c = change.parse(raw);
  const db = await getDb();
  const pid = crypto.randomUUID();
  const [b] = await db.select({ businessId: s.branches.businessId }).from(s.branches).where(eq(s.branches.id, session.branchId));
  await db.insert(s.auditLogs).values({ id: pid, businessId: b.businessId, branchId: session.branchId, terminalId: session.terminalId, actorId: session.staffId, action: "ai.proposal", entity: "ai_proposal", entityId: c.kind, after: { change: c, card } });
  return { id: pid, ...card };
}

/** The decision row's id is made from the proposal's id: the database itself refuses a second decision (double click, two tabs, retry). */
const decisionId = (pid: string) => { const h = createHash("sha256").update(`ai-decision:${pid}`).digest("hex"); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`; };

export async function decide(session: Session, pid: string, approve: boolean): Promise<R & { touched?: Touched }> {
  const db = await getDb();
  const [p] = await db.select().from(s.auditLogs).where(and(eq(s.auditLogs.id, pid), eq(s.auditLogs.action, "ai.proposal"), eq(s.auditLogs.actorId, session.staffId)));
  if (!p) return { ok: false, error: "This suggestion was not found" };
  if (p.branchId !== session.branchId) return { ok: false, error: "This suggestion is for another branch. Switch back to it first." };
  const c = change.parse((p.after as { change: unknown }).change);
  if (approve && Date.now() - p.createdAt.getTime() > LIFE_MS) return { ok: false, error: "This suggestion is too old. Ask again, so it uses today's figures." };
  if (approve) await requirePermission(NEEDS[c.kind]);
  const claimed = await db.insert(s.auditLogs).values({ id: decisionId(pid), businessId: p.businessId, branchId: p.branchId, terminalId: session.terminalId, actorId: session.staffId, action: approve ? "ai.approved" : "ai.rejected", entity: "ai_decision", entityId: pid }).onConflictDoNothing().returning({ id: s.auditLogs.id });
  if (!claimed.length) return { ok: false, error: "This was already decided" };
  if (!approve) return { ok: true, message: "Nothing was changed." };
  const r = await apply(session, c);
  if (!r.ok) await audit(session, { action: "ai.failed", entity: "ai_proposal", entityId: pid, reason: r.error });
  if (!r.ok) return r;
  const where = await touched(c).catch((e) => { console.error("[ai] touched", e); return null; }); // only for show: the change is already saved
  return where ? { ...r, touched: where } : r;
}

async function apply(session: Session, c: Change): Promise<R> {
  const db = await getDb();
  const done = (message: string): R => ({ ok: true, message });
  switch (c.kind) {
    case "opening_stock": {
      await setOpeningStock(session, c.date, c.lines);
      revalidatePath("/admin/inventory"); revalidatePath("/admin/recipes");
      return done(`Opening stock for ${c.date} saved.`);
    }
    case "stock_count": {
      let ok = 0;
      for (const l of c.lines) { const r = await stockCount(l.ingredientId, l.qty, l.unitId, "Stock count (AI assistant)"); if (!r.ok) return { ok: false, error: `${ok} of ${c.lines.length} saved, then: ${r.error}` }; ok++; }
      return done(`${ok} stock count${ok > 1 ? "s" : ""} saved.`);
    }
    case "wastage": { const r = await recordWastage({ ingredientId: c.ingredientId, qty: c.qty, unitId: c.unitId, reasonCodeId: c.reasonCodeId, note: c.note || undefined }); return r.ok ? done("Wastage recorded.") : r; }
    case "purchase": {
      let supplierId = c.supplierId;
      const find = async () => (await db.select({ id: s.suppliers.id }).from(s.suppliers).where(sql`lower(${s.suppliers.name}) = lower(${c.supplierName})`).limit(1))[0]?.id ?? null;
      supplierId ??= await find();
      if (!supplierId) { const r = await saveSupplier({ name: c.supplierName, isImporter: false }); if (!r.ok) return r; supplierId = await find(); }
      const r = await createPurchase({ supplierId, receiveNow: true, note: c.note || undefined, billDate: c.billDate, lines: c.lines });
      return r.ok ? done(`Bill of ${c.billDate} saved and stock updated.`) : r;
    }
    case "menu_show": {
      await db.update(s.menuItems).set({ isActive: c.show, updatedAt: new Date() }).where(inArray(s.menuItems.id, c.itemIds));
      await audit(session, { action: c.show ? "menu.item.activate" : "menu.item.deactivate", entity: "menu_item", entityId: c.itemIds.join(","), after: { by: "ai" } });
      menuChanged(session);
      return done(c.show ? "Back on the menu." : "Removed from the menu.");
    }
    case "menu_sold_out": {
      const v = { isAvailable: !c.soldOut, soldOutReason: null, updatedAt: new Date() };
      await db.insert(s.branchMenuItems).values(c.itemIds.map((itemId) => ({ branchId: session.branchId, itemId, ...v }))).onConflictDoUpdate({ target: [s.branchMenuItems.branchId, s.branchMenuItems.itemId], set: v });
      await audit(session, { action: c.soldOut ? "menu.sold_out" : "menu.available", entity: "menu_item", entityId: c.itemIds.join(","), after: { by: "ai" } });
      menuChanged(session);
      return done(c.soldOut ? "Marked sold out." : "Available again.");
    }
    case "sadqa_percent": {
      const percentBps = Math.round(c.percent * 100);
      await db.insert(s.sadqaRules).values(c.itemIds.map((itemId) => ({ itemId, percentBps, isActive: true }))).onConflictDoUpdate({ target: s.sadqaRules.itemId, set: { percentBps, isActive: true } });
      await audit(session, { action: "sadqa.rule", entity: "menu_item", entityId: c.itemIds.join(","), after: { percent: c.percent, by: "ai" } });
      revalidatePath("/admin/sadqa");
      return done(`Sadqa is now ${c.percent}% on ${c.itemIds.length} item${c.itemIds.length > 1 ? "s" : ""}, for sales from now on.`);
    }
    case "menu_price": {
      const row = and(eq(s.branchMenuItems.branchId, session.branchId), eq(s.branchMenuItems.itemId, c.itemId));
      const [[item], [own]] = await Promise.all([db.select().from(s.menuItems).where(eq(s.menuItems.id, c.itemId)), db.select().from(s.branchMenuItems).where(row)]);
      if (!item) return { ok: false, error: "Item not found" };
      const branchPrice = own?.price ?? null; // a branch may have its own price: that is the one the till uses
      if ((branchPrice ?? item.basePrice) !== c.oldPaisa) return { ok: false, error: "The price was changed in the meantime. Ask again." };
      if (branchPrice !== null) await db.update(s.branchMenuItems).set({ price: c.newPaisa, updatedAt: new Date() }).where(row);
      else await db.update(s.menuItems).set({ basePrice: c.newPaisa, updatedAt: new Date() }).where(eq(s.menuItems.id, c.itemId));
      await audit(session, { action: "menu.item.update", entity: "menu_item", entityId: c.itemId, before: { price: c.oldPaisa }, after: { price: c.newPaisa, by: "ai" } });
      menuChanged(session);
      return done(`${item.name} now costs Rs ${(c.newPaisa / 100).toLocaleString("en-PK")}.`);
    }
    case "menu_item": {
      const r = await saveItem({ name: c.name, categoryId: c.categoryId, priceRupees: c.priceRupees, isFavourite: false, groupIds: [] });
      if (!r.ok) return r;
      menuChanged(session);
      return done(`${c.name} is on the menu. Add its recipe, so that stock and profit are right.`);
    }
    case "expense": {
      const r = await saveExpense({ categoryId: c.categoryId, date: c.date, amountRupees: c.amountRupees, source: c.source, description: c.description || undefined });
      return r.ok ? done(`Expense of ${c.date} saved.`) : r;
    }
    case "menu_edit": {
      const [old] = await db.select().from(s.menuItems).where(eq(s.menuItems.id, c.itemId));
      if (!old) return { ok: false, error: "Item not found" };
      const to = { name: c.name ?? old.name, categoryId: c.categoryId ?? old.categoryId };
      await db.update(s.menuItems).set({ ...to, updatedAt: new Date() }).where(eq(s.menuItems.id, c.itemId));
      await audit(session, { action: "menu.item.update", entity: "menu_item", entityId: c.itemId, before: { name: old.name, categoryId: old.categoryId }, after: { ...to, by: "ai" } });
      const kept = appImageOf({ name: old.name }); // the website finds its own photos by name: a new name must not lose the photo
      if (kept && appImageOf({ name: to.name }) !== kept && !(await siteLook()).photos[c.itemId]) await audit(session, { action: PHOTO, entity: LOOK, entityId: c.itemId, after: { photo: kept } });
      menuChanged(session);
      return done(`${to.name} saved.`);
    }
    case "website_photo": {
      await audit(session, { action: PHOTO, entity: LOOK, entityId: c.itemId, after: { photo: c.file && `/api/photo/${c.file}` } });
      menuChanged(session); revalidatePath("/");
      return done(c.file ? "The new photo is on the website." : "The first photo is back on the website.");
    }
    case "website_popular": {
      await audit(session, { action: PICKS, entity: LOOK, entityId: session.branchId, after: { ids: c.itemIds } });
      menuChanged(session); revalidatePath("/");
      return done(c.itemIds.length ? "Popular on the website is changed." : "Popular follows the sales again.");
    }
    case "menu_category": { const r = await saveCategory(c.name); if (r.ok) menuChanged(session); return r.ok ? done(`Category ${c.name} added.`) : r; }
    case "recipe": {
      let ok = 0;
      for (const i of c.items) { const r = await saveRecipe(i.itemId, i.lines); if (!r.ok) return { ok: false, error: `${ok} of ${c.items.length} saved, then: ${r.error}` }; ok++; }
      return done(`${ok} recipe${ok > 1 ? "s" : ""} saved.`);
    }
    case "cost_price": {
      const old = await db.select({ id: s.ingredients.id, was: s.ingredients.avgCost }).from(s.ingredients).where(inArray(s.ingredients.id, c.lines.map((l) => l.ingredientId)));
      await db.transaction(async (tx) => { for (const l of c.lines) await tx.update(s.ingredients).set({ avgCost: l.paisa }).where(eq(s.ingredients.id, l.ingredientId)); });
      await audit(session, { action: "inventory.cost", entity: "ingredient", entityId: c.lines.map((l) => l.ingredientId).join(","), before: old, after: { lines: c.lines, by: "ai" } });
      revalidatePath("/admin/inventory"); revalidatePath("/admin/recipes");
      return done(`${c.lines.length} price${c.lines.length > 1 ? "s" : ""} saved.`);
    }
    case "ingredient": { const r = await saveIngredient({ name: c.name, baseUnitId: c.unitId, isImported: false, costPerUnitPaisa: c.paisa, reorderLevel: c.reorder, kcal: 0, protein: 0, carbs: 0, fat: 0 }); return r.ok ? done(`${c.name} added to stock. Put it in a recipe, so that sales take it off.`) : r; }
    case "supplier_payment": { const r = await paySupplier({ supplierId: c.supplierId, amountRupees: c.amountRupees, method: c.method, fromDrawer: false }); return r.ok ? done("Payment written down.") : r; }
    case "sadqa_given": { const r = await recordSadqaGiven({ date: c.date, amountRupees: c.amountRupees, note: c.note || undefined }); return r.ok ? done("Sadqa written down.") : r; }
    case "website_orders": { const r = await setWebsiteOrdering({ open: c.open, message: c.message, hours: c.hours }); return r.ok ? done(c.open ? "The website takes orders now." : "Website orders are switched off.") : r; }
    case "order_cancel": { const r = await voidOrder(c.orderId, c.reason); return r.ok ? done("Order cancelled. It stays in the record as cancelled.") : r; }
    case "remove_dummy": {
      let ok = 0; const failed: string[] = [];
      for (const x of c.items) {
        let r: R = { ok: true };
        if (x.what === "order") r = await voidOrder(x.id, "Test order (removed with the AI assistant)");
        else if (x.what === "expense") r = await deleteExpense(x.id);
        else if (x.what === "supplier") { await requirePermission("purchasing.manage"); await db.update(s.suppliers).set({ isActive: false }).where(eq(s.suppliers.id, x.id)); }
        else if (x.what === "ingredient") { await requirePermission("inventory.adjust"); await db.update(s.ingredients).set({ isActive: false }).where(eq(s.ingredients.id, x.id)); }
        else { await requirePermission("menu.manage"); await db.update(s.menuItems).set({ isActive: false, updatedAt: new Date() }).where(eq(s.menuItems.id, x.id)); }
        if (r.ok) ok++; else failed.push(`${x.name}: ${r.error}`);
      }
      await audit(session, { action: "ai.remove_dummy", entity: "ai_cleanup", after: { items: c.items, removed: ok, failed } });
      menuChanged(session); for (const p of ["/admin/orders", "/admin/expenses", "/admin/inventory", "/admin/purchasing"]) revalidatePath(p);
      return failed.length ? { ok: false, error: `${ok} removed. Not removed: ${failed.slice(0, 5).join("; ")}` } : done(`${ok} removed.`);
    }
    case "remember": await audit(session, { action: "ai.memory", entity: "ai_memory", entityId: session.branchId, after: { fact: c.fact } }); return done("Remembered.");
    case "shop_notes": await audit(session, { action: "ai.notes", entity: "ai_notes", entityId: session.branchId, after: { name: c.name, text: c.text } }); return done(c.text ? "Learned. It is used from the next question on." : "The notes are taken away.");
    case "forget": await audit(session, { action: "ai.forget", entity: "ai_memory", entityId: session.branchId, after: { memoryId: c.memoryId } }); return done("Forgotten.");
    default: return applyOffice(c);
  }
}

function menuChanged(session: Session) {
  publish(session.branchId, { type: "menu.changed" });
  for (const p of ["/admin/menu", "/admin/recipes", "/admin/sadqa", "/"]) revalidatePath(p);
}

/**
 * "On day one we had 50 kg": makes the record show exactly that at the start of `date`. The difference is booked just before the day
 * begins, so repeating the same statement changes nothing, and a stock count made later keeps today's quantity right.
 */
export async function setOpeningStock(session: Session, date: string, lines: { ingredientId: string; base: number }[]) {
  const db = await getDb();
  const start = startOf(date), at = new Date(start.getTime() - 1);
  await db.transaction(async (tx) => {
    for (const l of lines) {
      const mine = and(eq(s.ingredientStock.branchId, session.branchId), eq(s.ingredientStock.ingredientId, l.ingredientId));
      const [ing] = await tx.select().from(s.ingredients).where(eq(s.ingredients.id, l.ingredientId));
      if (!ing) throw new UserError("Ingredient not found");
      const [cur] = await tx.select().from(s.ingredientStock).where(mine).for("update"); // a sale at this very moment waits its turn
      const [mv] = await tx.select({ q: sql`coalesce(sum(${s.stockMovements.quantity}), 0)` }).from(s.stockMovements).where(and(eq(s.stockMovements.branchId, session.branchId), eq(s.stockMovements.ingredientId, l.ingredientId), gte(s.stockMovements.createdAt, start)));
      const diff = Math.round((l.base - (Number(cur?.quantity ?? 0) - Number(mv.q))) * 10_000) / 10_000;
      if (!diff) continue;
      await applyMovement(tx, { branchId: session.branchId, ingredientId: l.ingredientId, qty: diff, type: "adjustment", unitCost: ing.avgCost, staffId: session.staffId, at, note: `Opening stock on ${date} (AI assistant)` });
      await absorbIntoLaterCount(tx, { branchId: session.branchId, ingredientId: l.ingredientId, qty: diff, at, staffId: session.staffId });
    }
  });
  await audit(session, { action: "inventory.opening", entity: "ingredient", after: { date, lines } });
}

/** Facts the owner asked it to remember (newest 40), without the ones taken back. */
export async function memories(branchId: string): Promise<{ id: string; fact: string }[]> {
  const db = await getDb();
  const rows = await db.select({ id: s.auditLogs.id, action: s.auditLogs.action, after: s.auditLogs.after }).from(s.auditLogs).where(and(eq(s.auditLogs.entity, "ai_memory"), eq(s.auditLogs.entityId, branchId))).orderBy(desc(s.auditLogs.createdAt)).limit(200);
  const gone = new Set(rows.filter((r) => r.action === "ai.forget").map((r) => (r.after as { memoryId: string }).memoryId));
  return rows.filter((r) => r.action === "ai.memory" && !gone.has(r.id)).slice(0, 40).map((r) => ({ id: r.id, fact: (r.after as { fact: string }).fact }));
}

/** The shop's background as the owner wrote it down. It holds rates and salaries: only for a login that may see both. It lives in the database, never in the code. */
export async function shopNotes(session: Session): Promise<{ name: string; text: string; date: string } | null> {
  if (!session.can("report.financial") || !session.can("staff.salary_view")) return null;
  const db = await getDb();
  const [r] = await db.select({ after: s.auditLogs.after, at: s.auditLogs.createdAt }).from(s.auditLogs).where(and(eq(s.auditLogs.entity, "ai_notes"), eq(s.auditLogs.entityId, session.branchId))).orderBy(desc(s.auditLogs.createdAt)).limit(1);
  const n = r?.after as { name: string; text: string } | undefined;
  return n?.text ? { ...n, date: r.at.toLocaleDateString("en-CA", { timeZone: "Asia/Karachi" }) } : null;
}
