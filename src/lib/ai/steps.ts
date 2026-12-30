import { span as period, type Visual } from "./visuals";

/** What the person sees while the assistant works: which part of the software it is reading, and a glimpse of what it found there. */
export type Preview = { facts: [string, string][]; columns: string[]; rows: string[][]; more: number };
export type Step = { id: string; state: "run" | "done" | "error"; label: string; detail: string; found?: string; href?: string; preview?: Preview; visual?: Visual };
export type StreamEvent =
  | { t: "step"; step: Step }
  | { t: "writing" }
  | { t: "done"; reply: string; cards: { id: string; title: string; lines: string[]; warnings: string[] }[]; pdf: boolean; next: string[]; used: number; limit: number }
  | { t: "error"; error: string };

const PLACES: Record<string, [label: string, href: string]> = {
  dashboard: ["Dashboard", "/admin"], profit: ["Accounts: profit and loss", "/admin/accounts"], report: ["Reports", "/admin/reports"], stock: ["Inventory: stock", "/admin/inventory"],
  stock_history: ["Inventory: movement log", "/admin/inventory"], day_checklist: ["Orders, bills and expenses, day by day", "/admin/purchasing"], check_records: ["Checking records that do not fit", "/admin/inventory"],
  missing_data: ["Which data is still missing", "/admin/inventory"], dummy_data: ["Looking for test records", ""],
  periods: ["All periods side by side", "/admin/reports"],
  website_look: ["Website: photos and Popular", "/"],
  restock: ["Inventory: how long it will last", "/admin/inventory"],
  menu: ["Menu", "/admin/menu"], recipe_costs: ["Recipes: food cost", "/admin/recipes"], sadqa: ["Daily Sadqa", "/admin/sadqa"], compare: ["Dashboard: two periods side by side", "/admin"], make_pdf: ["Making the PDF", ""],
  query: ["Searching the records", "/admin/reports"], analyse: ["Sales analysis", "/admin/reports"], customers: ["Customers", "/admin/customers"], orders: ["Orders Record", "/admin/orders"], staff: ["Staff", "/admin/staff"], attendance: ["Attendance", "/admin/attendance"], payroll: ["Payroll", "/admin/payroll"], expenses: ["Expenses", "/admin/expenses"], purchases: ["Purchasing: bills and payments", "/admin/purchasing"],
  day_end: ["Accounts: cash of the day", "/admin/accounts"], deliveries: ["Deliveries and riders", "/admin/reports"], tax_invoices: ["Tax Invoices", "/admin/tax-invoices"], setup: ["Settings, printers, branches and roles", "/admin/settings"], activity: ["Activity log", "/admin"],
  weather: ["Weather in Mianwali", ""],
  watch: ["Compared with what is normal here", "/admin"],
  sadqa_what_if: ["Daily Sadqa: past sales recalculated", "/admin/sadqa"], suppliers: ["Purchasing: suppliers", "/admin/purchasing"],
};
const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const words = (k: string) => { const w = k.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase(); return w.charAt(0).toUpperCase() + w.slice(1); };

export function describeStep(id: string, name: string, json: string): Step {
  let a: Record<string, unknown> = {};
  try { a = (JSON.parse(json || "{}") as Record<string, unknown>) ?? {}; } catch { /* shown without details */ }
  if (name.startsWith("propose_")) return { id, state: "run", label: "Preparing a card for your approval", detail: "" };
  const [label, page] = PLACES[name] ?? ["Reading the records", "/admin"];
  const span = isDay(a.from) || isDay(a.to) ? (isDay(a.from) && isDay(a.to) ? period(a.from, a.to) : isDay(a.from) ? `${period(a.from, a.from)} – today` : `day one – ${period(String(a.to), String(a.to))}`) : isDay(a.at) ? period(a.at, a.at) : isDay(a.date) ? period(a.date, a.date) : "";
  const other = isDay(a.againstFrom) && isDay(a.againstTo) ? `against ${period(a.againstFrom, a.againstTo)}` : "";
  const what = [name === "query" ? a.title : undefined, a.ingredient, a.search, a.customer, a.item, a.orderNo, a.month, a.person, Array.isArray(a.groupBy) && a.groupBy.length ? `by ${a.groupBy.join(" and ").replace(/_/g, " ")}` : undefined, a.withItem, name === "report" && typeof a.key === "string" ? words(a.key.replace(/-/g, " ")) : undefined, typeof a.percent === "number" ? `${a.percent}%` : undefined].filter((x): x is string => typeof x === "string");
  const q = new URLSearchParams();
  if (["accounts", "reports", "sadqa", "orders"].some((p) => page.endsWith(p)) || page === "/admin") { if (isDay(a.from)) q.set("from", a.from); if (isDay(a.to)) q.set("to", a.to); }
  if (name === "report" && typeof a.key === "string") q.set("report", a.key);
  if (name === "stock" && isDay(a.at)) q.set("asof", a.at);
  return { id, state: "run", label, detail: [...what, span, other].filter(Boolean).join(" · ").slice(0, 120), href: !page ? undefined : q.size ? `${page}?${q}` : page };
}

const cell = (v: unknown): string => (v === null || v === undefined ? "" : typeof v === "boolean" ? (v ? "Yes" : "No") : typeof v === "object" ? "" : String(v).slice(0, 90));
const isRow = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** In a few words, what was found there. */
export function foundIn(p: Preview | undefined, v: Visual | undefined): string {
  if (v?.board) { const { periods: p, unit } = v.board; return `${p.length} ${unit}${p.length > 1 ? "s" : ""} found`; }
  if (v?.tiles[0]) return `${v.tiles[0].label} ${v.tiles[0].value}`;
  if (p?.facts[0]) return `${p.facts[0][0]} ${p.facts[0][1]}`.slice(0, 48);
  const rows = p ? p.rows.length + p.more : 0;
  return rows ? `${rows} ${rows === 1 ? "record" : "records"}` : "Nothing recorded";
}

/** The answer, and the questions the AI offers next (its last line, "NEXT: a | b | c"). */
export function splitNext(raw: string): { reply: string; next: string[] } {
  const text = raw.replace(/\*\*|__/g, "").replace(/^#+\s+/gm, "").replace(/^(\s*[-•]\s+)(?:[-•]\s+)+/gm, "$1").replace(/^\s*[-•]\s*/, ""); // plain text on the page
  const m = /(?:^|\n)[ \t>*_-]*NEXT[*_ \t]*:([\s\S]*)$/i.exec(text);
  if (!m) return { reply: text.trim(), next: [] };
  const next = m[1].split(/[|\n]/).map((q) => q.replace(/^[\s\-*•]*(?:\d{1,2}[.)]\s+)?|[\s*]+$/g, "")).filter((q) => q.length > 3 && q.length <= 120);
  return { reply: text.slice(0, m.index).trim(), next: [...new Set(next)].slice(0, 3) };
}

/** The same data the AI received, cut down to a few figures and rows. */
export function previewOf(out: unknown): Preview | undefined {
  const facts: [string, string][] = [];
  let list: unknown[] = Array.isArray(out) ? out : [];
  if (isRow(out)) for (const [k, v] of Object.entries(out)) {
    if (k === "from" || k === "to" || k === "note" || k === "tell") continue;
    if (Array.isArray(v)) { if (!list.length && v.some(isRow)) list = v; } else if (!isRow(v) && cell(v) && facts.length < 6) facts.push([words(k), cell(v)]);
  }
  const rows = list.filter(isRow), columns = [...new Set(rows.slice(0, 4).flatMap((r) => Object.keys(r).filter((k) => cell(r[k]) !== "")))].slice(0, 4);
  if (!facts.length && !rows.length) return undefined;
  return { facts, columns: columns.map(words), rows: rows.slice(0, 4).map((r) => columns.map((c) => cell(r[c]))), more: Math.max(0, rows.length - 4) };
}
