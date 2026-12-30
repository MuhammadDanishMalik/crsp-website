/** The little formatting an answer may carry: "## heading", "- point", "1. step", "| a | b |" and **bold**. Everything else is plain text. */
type Items = { lead?: string; text: string }[];
export type Block = { t: "head"; text: string } | { t: "text"; text: string } | { t: "points"; items: Items } | { t: "steps"; items: Items } | { t: "table"; head: string[]; rows: string[][] };

const bare = (s: string) => s.replace(/\*\*|__/g, "").trim();
const cells = (l: string) => l.trim().replace(/^\||\|$/g, "").split("|").map(bare);
/** "**Zinger:** sells most" and "Zinger: sells most" both start with what the line is about. */
function item(raw: string) {
  const m = /^\*\*(.{2,60}?)\*\*\s*[:–—-]?\s*(.+)$/.exec(raw) ?? /^([^:.?!،۔\n]{2,42}):\s+(.+)$/.exec(raw);
  return m && bare(m[2]) ? { lead: bare(m[1]).replace(/:$/, ""), text: bare(m[2].replace(/^\**:?\s*/, "")) } : { text: bare(raw) };
}

export function blocks(text: string): Block[] {
  const out: Block[] = [], last = () => out.at(-1);
  for (const line of text.split("\n")) {
    const l = line.trim();
    if (!l || /^([-*_]\s*){3,}$/.test(l)) continue;
    const point = /^[-•*]\s+(.*)$/.exec(l), step = /^\d{1,2}[.)]\s+(.*)$/.exec(l), b = last();
    if (/^#{1,6}\s/.test(l) || /^\*\*[^*]{2,60}\*\*:?$/.test(l)) out.push({ t: "head", text: bare(l.replace(/^#+\s+/, "")).replace(/:$/, "") });
    else if (/^\|.*\|$/.test(l)) {
      if (/^[|\s:-]+$/.test(l)) continue;
      if (b?.t === "table") b.rows.push(cells(l)); else out.push({ t: "table", head: cells(l), rows: [] });
    } else if (point || step) {
      const t = step ? "steps" as const : "points" as const, it = item((point ?? step)![1]);
      if (b && b.t === t && "items" in b) b.items.push(it); else out.push({ t, items: [it] });
    } else out.push({ t: "text", text: bare(l) });
  }
  return out;
}
/** The same answer without any marks, for the PDF and for reading aloud. */
export const plain = (text: string) => blocks(text).flatMap((b) => (b.t === "table" ? [b.head, ...b.rows].map((r) => r.join("  ·  ")) : b.t === "points" || b.t === "steps" ? b.items.map((i, k) => `${b.t === "steps" ? `${k + 1}.` : "•"} ${i.lead ? `${i.lead}: ` : ""}${i.text}`) : [b.text])).join("\n");

const LETTERS: Record<string, string> = Object.fromEntries("क k ख kh ग g घ gh ङ n च ch छ chh ज j झ jh ञ n ट t ठ th ड d ढ dh ण n त t थ th द d ध dh न n प p फ ph ब b भ bh म m य y र r ल l व w श sh ष sh स s ह h अ a आ aa इ i ई ee उ u ऊ oo ए e ऐ ai ओ o औ au ऑ o ा a ि i ी i ु u ू oo े e ै ai ो o ौ au ॉ o ृ ri ं n ँ n ः h । .".split(" ").reduce<[string, string][]>((a, x, i, all) => (i % 2 ? a : [...a, [x, all[i + 1]]]), []));
const NUKTA: Record<string, string> = { क: "q", ख: "kh", ग: "gh", ज: "z", फ: "f", ड: "r", ढ: "rh" };
/** The model sometimes drops one Hindi word into a Roman Urdu answer, which many here cannot read: such a word is spelled in Roman. An answer written in Hindi stays as it is. */
export function oneScript(text: string): string {
  const hindi = text.match(/[\u0900-\u097F]/g)?.length ?? 0, latin = text.match(/[A-Za-z]/g)?.length ?? 0;
  if (!hindi || latin < hindi * 4) return text;
  return text.normalize("NFD").replace(/[\u0900-\u097F]+/g, (w) => w.replace(/([क-ह])(़?)([ा-ौॉृ्]?)(?=(.?))/g, (_, c: string, dot: string, sign: string, after: string) => (dot && NUKTA[c] ? NUKTA[c] : LETTERS[c]) + (sign === "्" ? "" : sign ? LETTERS[sign] ?? "" : after ? "a" : "")).replace(/[\u0900-\u097F]/g, (c) => LETTERS[c] ?? "")).normalize("NFC");
}
