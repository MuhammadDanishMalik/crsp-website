/** Pure helpers for the AI assistant: names and units as people write them → rows in the database. */
export type Named = { id: string; name: string; alt?: string | null };
const norm = (x: string) => x.toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();

/** Exact name first, then a single unambiguous partial match. Never guesses between two candidates. */
export function matchName<T extends Named>(query: string, list: T[]): { hit: T; close?: undefined } | { hit: null; close: string[] } {
  const q = norm(query);
  if (!q) return { hit: null, close: [] };
  const exact = list.filter((x) => norm(x.name) === q || (x.alt && norm(x.alt) === q));
  if (exact.length === 1) return { hit: exact[0] };
  const part = exact.length ? exact : list.filter((x) => norm(x.name).includes(q) || q.includes(norm(x.name)));
  if (part.length === 1) return { hit: part[0] };
  const words = q.split(" ").filter((w) => w.length > 2);
  const close = part.length ? part : list.filter((x) => words.some((w) => norm(x.name).includes(w)));
  return { hit: null, close: close.slice(0, 8).map((x) => x.name) };
}

const UNIT_ALIASES: Record<string, string> = {
  kgs: "kg", kilo: "kg", kilos: "kg", kilogram: "kg", kilograms: "kg", gm: "g", gms: "g", gram: "g", grams: "g",
  l: "l", ltr: "l", liter: "l", litre: "l", liters: "l", litres: "l", mls: "ml", pcs: "pc", piece: "pc", pieces: "pc", nos: "pc",
};
export function matchUnit<T extends { id: string; code: string }>(code: string, units: T[]): T | undefined {
  const c = code.trim().toLowerCase().replace(/\.$/, "");
  const find = (x: string) => units.find((u) => u.code.toLowerCase() === x);
  return find(c) ?? (UNIT_ALIASES[c] ? find(UNIT_ALIASES[c]) : undefined);
}

export const isDay = (d: unknown): d is string => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d);

/** Every day from..to, inclusive. */
export function eachDay(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T12:00:00Z`); t <= Date.parse(`${to}T12:00:00Z`); t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}
