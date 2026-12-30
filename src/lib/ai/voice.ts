import "server-only";
import { and, eq, gte, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import { audit } from "@/lib/auth/audit";
import type { Session } from "@/lib/auth/session";
import { businessDate } from "@/lib/domain/dates";
import { runtimeEnv } from "@/lib/env";
import { AiError, aiConfig, aiProblem } from "./provider";

export const MAX_AUDIO = 6 * 1024 * 1024;
const PER_MINUTE = 8, PER_DAY = 300;
// Words of this shop and trade: the listener then writes them right instead of guessing at a similar word.
const HINT = "CRSP POS. Broast, Zinger, burger, wings, nuggets, fries, wrap, deal, Mirinda, sale, order, stock, recipe, sadqa, discount, delivery, takeaway, cashier, munafa, kharcha.";
// Without the Urdu words it hears "saarhe chaar sau" (450) as 400.
const HINT_UR = "آج کی سیل، آرڈر، سٹاک، منافع، خرچہ، صدقہ۔ زنگر برگر، چکن بروسٹ، کولڈ ڈرنک، ڈیل، ساڑھے تین سو ایم ایل، ساڑھے چار سو روپے، ڈیڑھ سو، ڈھائی سو، کارٹن۔";
const TYPES: Record<string, string> = { "audio/webm": "webm", "audio/mp4": "m4a", "audio/ogg": "ogg", "audio/wav": "wav", "audio/mpeg": "mp3" };

/** What was said, as text. The recording is passed on and never stored; the text goes into the question box, where the person can correct it. */
export async function hear(session: Session, audio: Blob): Promise<string> {
  const problem = aiProblem();
  if (problem) throw new AiError(problem);
  const ext = TYPES[audio.type.split(";")[0]];
  if (!ext) throw new AiError("This kind of recording cannot be read. Type the question instead.");
  const db = await getDb(), mine = and(eq(s.auditLogs.entity, "ai_voice"), eq(s.auditLogs.entityId, businessDate()));
  const [[day], [minute]] = await Promise.all([
    db.select({ n: sql<number>`count(*)::int` }).from(s.auditLogs).where(mine),
    db.select({ n: sql<number>`count(*)::int` }).from(s.auditLogs).where(and(mine, eq(s.auditLogs.actorId, session.staffId), gte(s.auditLogs.createdAt, new Date(Date.now() - 60_000)))),
  ]);
  if (day.n >= PER_DAY) throw new AiError("Today's limit for speaking is used up. Typing still works.");
  if (minute.n >= PER_MINUTE) throw new AiError("Too many recordings at once. Wait a minute.");
  await audit(session, { action: "ai.voice", entity: "ai_voice", entityId: businessDate() });
  const said = await listen(audio, ext, HINT);
  // Urdu speech comes back in Hindi letters when the language is left open: listen again as Urdu. English stays as it is.
  const text = /[\u0900-\u097F]/.test(said) ? (await listen(audio, ext, HINT_UR, "ur").catch(() => "")) || said : said;
  if (!text || [HINT, HINT_UR].includes(text)) throw new AiError("Nothing was heard. Speak a little closer and try again.");
  return text;
}

async function listen(audio: Blob, ext: string, hint: string, language?: string): Promise<string> {
  const c = aiConfig(), form = new FormData();
  form.set("file", audio, `question.${ext}`);
  form.set("model", (runtimeEnv("AI_VOICE_MODEL") ?? "").trim() || "openai/whisper-large-v3");
  form.set("prompt", hint); form.set("temperature", "0"); form.set("response_format", "json");
  if (language) form.set("language", language);
  let res: Response;
  try { res = await fetch(`${c.base}/audio/transcriptions`, { method: "POST", headers: { authorization: `Bearer ${c.key}` }, body: form, cache: "no-store", signal: AbortSignal.timeout(30_000) }); }
  catch { throw new AiError("The recording could not be sent. Try again, or type it."); }
  if (!res.ok) { console.error(`[ai] voice ${res.status} ${(await res.text().catch(() => "")).slice(0, 300).replaceAll(c.key, "[key]")}`); throw new AiError("The recording could not be turned into text. Try again, or type it."); }
  return String(((await res.json().catch(() => null)) as { text?: string } | null)?.text ?? "").trim().slice(0, 2000);
}
