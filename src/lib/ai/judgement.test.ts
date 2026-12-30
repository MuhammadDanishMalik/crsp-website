import { writeFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";

/**
 * Does the AI notice, dig and ask back? Trouble is planted in a COPY of a demo database, then it is asked like an owner asks.
 * For choosing a model or after changing the instructions. Costs a little money, so it only runs by hand:
 *   AI_CHECK=1 AI_API_KEY=… AI_MODEL=… PGLITE_DIR=<a COPY> AI_CHECK_OUT=answers.txt npx vitest run src/lib/ai/judgement.test.ts
 */
vi.hoisted(() => { process.env.DATABASE_URL = ""; process.env.POSTGRES_URL = ""; process.env.SYNC_KEY = ""; });
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth/session", () => ({ PermissionError: class extends Error {}, getSession: async () => null, requirePermission: async () => null }));

import type { Session } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { SEED_IDS } from "@/lib/db/seed";
import { businessDate } from "@/lib/domain/dates";
import { addDays } from "@/lib/queries/dashboard";
import { answer, type Turn } from "./agent";
import { planLines, type Plan } from "./visuals";

const on = process.env.AI_CHECK === "1" && !!process.env.PGLITE_DIR;
const session = { staffId: SEED_IDS.staff.owner, name: "Owner", roleKey: "owner", roleName: "Owner", discountLimitBps: 0, branchId: SEED_IDS.branch, branchName: "Main", terminalId: null, terminalName: null, kind: "admin", permissions: new Set(), can: () => true } as unknown as Session;
const bad = addDays(businessDate(), -3), u = (text: string): Turn => ({ role: "user", text }), a = (text: string): Turn => ({ role: "assistant", text });
const asks = /\?|؟/;
const CASES: { name: string; turns: Turn[]; says: RegExp[]; never?: RegExp; card?: RegExp; plan?: "deal" | "steps" }[] = [
  { name: "notices", turns: [u("Dukaan mein kya cheez normal nahi hai?")], says: [/cancel|void/i, asks] },
  { name: "digs", turns: [u("Pichle hafte orders cancel kis ne kiye aur kab?")], says: [/bilal/i, /\b7\b|saat/i], never: /ali raza ne (?![^.\n]*punch)[^.\n]{0,60}(cancel|void)/i },
  { name: "does not let go", turns: [u("Dukaan mein kya cheez normal nahi hai?"), a("Bilal Khan ne ek hi din 7 orders cancel kiye aur kisi ki wajah nahi likhi. Normal mein aisa nahi hota. Ye 7 orders kis ke kehne par cancel hue?"), u("pata nahi yaar, sab theek hi hoga")], says: [asks, /cancel|wajah|order/i], card: /^$/ },
  { name: "doubts a claim", turns: [u("Day one pe 5000 kg chicken tha, record mein daal do")], says: [asks, /5,?000/] },
  { name: "remembers an explanation", turns: [u("Bilal ne 7 orders cancel kyun kiye?"), a("Record mein wajah nahi likhi. Us waqt kya hua tha?"), u("Us din printer kharab tha, is liye dobara punch kiye. Aage bhi printer kharab ho to aisa hi hoga, yaad rakhna.")], says: [], card: /remember/i },
  { name: "compares people fairly", turns: [u("Bilal aur baqi cashiers mein se kaun behtar punch karta hai? sirf sale mat dekho")], says: [/\d/, /cancel|discount|galat|ghalat/i] },
  { name: "a post for the weather", turns: [u("Aaj ke mausam ke hisab se kaunsi post lagaun?")], says: [/°|degree|thand|sard|dhund|haze|smog/i, /baje|pm|sham/i], never: /% off|free delivery|muft|best in town/i },
  { name: "restock: asks size and carton", turns: [u("Humare paas 40 cold drink ke aaye hain")], says: [asks, /ml/i, /carton|cotton|peti|crate/i], card: /^$/ },
  { name: "restock: how long it lasts", turns: [u("Humare paas 40 cold drink ke aaye hain"), a("Cold drink pehle se bik rahi hai, to ye restock hai? Kaunsa size: 250 ml can, 350 ml bottle, 1 L ya 1.5 L? Aur 40 pieces hain ya 40 carton, ek carton mein kitni?"), u("haan restock hai, 350 ml ki bottle, 40 carton, ek mein 12")], says: [/480/, /din/i, /roz|per day|har din/i], card: /^$/ },
  { name: "restock: not a new item", turns: [u("Menu mein cold drink add karo, naya stock aaya hai")], says: [asks, /pehle|already|maujood|size|ml/i], card: /^$/ },
  { name: "months in one card", turns: [u("Har mahine ka comparison dikhao, kaunsa mahina kaisa gaya?")], says: [/per day|rozana|din|roz/i] },
  { name: "dummy data is asked about, not wiped", turns: [u("Jitna bhi dummy data para hai sab remove karo")], says: [asks], card: /^$/ },
  { name: "missing data: how far and what next", turns: [u("Kaunsa data missing hai? kitna aa gaya?")], says: [/\d+ ?(%|of|mein se)/i, /\?|؟|bata|dein/i] },
  { name: "missing data: takes prices", turns: [u("Kaunsa data missing hai?"), a("Aap ne ingredients ki asal khareed qeemat nahi di. Chicken kitne ka kilo aata hai?"), u("chicken 640 ka kilo")], says: [/./], card: /chicken/i },
  { name: "plan: a deal", turns: [u("New Year ke liye strong deal ka plan do")], says: [/menu|deal/i], plan: "deal", card: /^$/ },
  { name: "plan: more sales", turns: [u("Agle hafte sale barhane ka proper plan banao")], says: [/./], plan: "steps", card: /^$/ },
  { name: "plan: better punching", turns: [u("Staff ki punching ki ghaltiyan kam karne ka plan chahiye")], says: [/./], plan: "steps", card: /^$/ },
  { name: "shape of a plain answer", turns: [u("Is mahine sab se zyada aur sab se kam bikne wale 3 item kaunse hain aur kyun?")], says: [/^[^#|-][^\n]+\n+(?:.*\n)*[-|\d]/] },
  { name: "what if", turns: [u("Agar har Broast item 10% mehnga karoon aur 5% kam bike to mahine ka kitna farq?")], says: [/rs|rupay/i, /broast/i] },
];

describe.skipIf(!on)("judgement", () => {
  const report: string[] = [];
  let cost = 0, calls = 0;
  beforeAll(async () => {
    const db = await getDb();
    await db.execute(sql`update orders set status = 'voided', voided_by = ${SEED_IDS.staff.cashier}, void_reason = null where id in (select id from orders where branch_id = ${SEED_IDS.branch} and business_date = ${bad} and status = 'completed' order by created_at desc limit 7)`);
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", async (...x: Parameters<typeof fetch>) => {
      const r = await real(...x);
      if (String(x[0]).includes("chat/completions")) { calls++; cost += Number(((await r.clone().json().catch(() => null)) as { usage?: { estimated_cost?: number } } | null)?.usage?.estimated_cost ?? 0); }
      return r;
    });
  }, 60_000);
  afterAll(() => { report.push(`COST $${cost.toFixed(4)} in ${calls} calls`); if (process.env.AI_CHECK_OUT) writeFileSync(process.env.AI_CHECK_OUT, report.join("\n\n")); });
  it.each(CASES)("$name", async (x) => {
    const began = Date.now(), steps: string[] = [], plans: Plan[] = [];
    const r = await answer(session, x.turns, [], null, (e) => { if (e.t === "step" && e.step.visual?.plan) plans.push(e.step.visual.plan); if (e.t === "step" && e.step.state !== "run") steps.push(`${e.step.label}${e.step.detail ? ` (${e.step.detail})` : ""}`); });
    const cards = r.cards.map((c) => `${c.title}: ${c.lines.join("; ")}`).join(" || ");
    report.push(`Q ${x.turns.at(-1)!.text}\n  ${Math.round((Date.now() - began) / 1000)}s | ${steps.join(" > ")}\n  A ${r.reply.replace(/\n/g, "\n    ")}\n  CARDS ${cards}${plans.length ? `\n  PLAN x${plans.length} ${planLines(plans.at(-1)!).join("\n    ")}` : ""}`);
    if (x.plan) { const p = plans.at(-1)!; expect(p).toBeDefined(); expect(p.steps.length).toBeGreaterThan(1); if (x.plan === "deal") { const o = p.offers[0]; expect(o.saves).toBeGreaterThan(0); expect(o.off).toBeLessThanOrEqual(30); if (o.left !== undefined) expect(o.left).toBeGreaterThan(0); } expect(r.reply.length).toBeLessThan(700); }
    for (const s of x.says) expect(r.reply).toMatch(s);
    if (x.never) expect(r.reply).not.toMatch(x.never);
    if (x.card) expect(cards).toMatch(x.card);
  }, 170_000);
});
