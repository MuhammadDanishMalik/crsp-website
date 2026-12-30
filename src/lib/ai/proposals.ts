import "server-only";
import { createHash } from "node:crypto";
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { UserError, type R } from "@/lib/actions/_guard";
import { recordWastage, stockCount } from "@/lib/actions/inventory";
import { createPurchase, saveSupplier } from "@/lib/actions/purchasing";
import { audit } from "@/lib/auth/audit";
import { requirePermission, type Session } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import type { Permission } from "@/lib/domain/permissions";
import { absorbIntoLaterCount, applyMovement } from "@/lib/inventory/stock";
import { publish } from "@/lib/realtime/bus";
import { startOf } from "./facts";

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
  z.object({ kind: z.literal("remember"), fact: z.string().min(3).max(300) }),
  z.object({ kind: z.literal("forget"), memoryId: id }),
]);
export type Change = z.infer<typeof change>;
export type Card = { id: string; title: string; lines: string[]; warnings: string[] };

export const NEEDS: Record<Change["kind"], Permission> = {
  opening_stock: "inventory.adjust", stock_count: "inventory.adjust", wastage: "inventory.wastage", purchase: "purchasing.manage",
  menu_show: "menu.manage", menu_sold_out: "menu.availability", sadqa_percent: "sadqa.manage", remember: "dashboard.view", forget: "dashboard.view",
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

export async function decide(session: Session, pid: string, approve: boolean): Promise<R> {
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
  return r;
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
    case "remember": await audit(session, { action: "ai.memory", entity: "ai_memory", entityId: session.branchId, after: { fact: c.fact } }); return done("Remembered.");
    case "forget": await audit(session, { action: "ai.forget", entity: "ai_memory", entityId: session.branchId, after: { memoryId: c.memoryId } }); return done("Forgotten.");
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
