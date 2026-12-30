import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import { audit } from "@/lib/auth/audit";
import type { Session } from "@/lib/auth/session";
import { businessDate } from "@/lib/domain/dates";
import { AiError, aiConfig } from "./provider";

/** Questions asked today by the whole shop. Counted in the database, so a restart does not reset it. */
export async function usedToday(): Promise<number> {
  const db = await getDb();
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(s.auditLogs).where(and(eq(s.auditLogs.entity, "ai"), eq(s.auditLogs.entityId, businessDate())));
  return Number(r?.n ?? 0);
}

const PER_MINUTE = 8;
const g = globalThis as unknown as { __crspAiRate?: Map<string, { times: number[]; busy: boolean }> };
const rate: Map<string, { times: number[]; busy: boolean }> = (g.__crspAiRate ??= new Map());

/** Takes one question out of today's allowance before any paid call. Returns the function that ends the turn. */
export async function takeTurn(session: Session): Promise<{ used: number; limit: number; done: () => void }> {
  const now = Date.now();
  const r = rate.get(session.staffId) ?? { times: [], busy: false };
  r.times = r.times.filter((t) => now - t < 60_000);
  if (r.busy) throw new AiError("The last question is still being answered.");
  if (r.times.length >= PER_MINUTE) throw new AiError("Too many questions at once. Wait a minute.");
  r.busy = true; r.times.push(now); rate.set(session.staffId, r);
  const done = () => { r.busy = false; };
  try {
    const limit = aiConfig().dailyLimit, used = await usedToday();
    if (used >= limit) throw new AiError(`Today's limit of ${limit} questions is used up. It starts again tomorrow.`);
    await audit(session, { action: "ai.question", entity: "ai", entityId: businessDate() });
    return { used: used + 1, limit, done };
  } catch (e) { done(); throw e; }
}
