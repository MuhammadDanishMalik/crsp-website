"use client";
import { useEffect, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { Sparkles } from "lucide-react";
import type { Touched } from "@/lib/ai/touched";

/** What the assistant changed after an Approve, until the person has looked at that page. Kept in this window only. */
const KEY = "crsp-ai-marks", EVENT = "crsp-ai-marks";
const read = () => { try { return sessionStorage.getItem(KEY) ?? "[]"; } catch { return "[]"; } };
const list = (raw: string): Touched[] => { try { return JSON.parse(raw) as Touched[]; } catch { return []; } };
const write = (x: Touched[]) => { try { sessionStorage.setItem(KEY, JSON.stringify(x.slice(-20))); } catch { /* full: no glow */ } window.dispatchEvent(new Event(EVENT)); };
export const markPage = (t: Touched) => write([...list(read()), t]);
const listen = (f: () => void) => { window.addEventListener(EVENT, f); return () => window.removeEventListener(EVENT, f); };

/** In the sidebar: the page the assistant changed dissolves into the AI colours, and keeps a small sign until it is opened. */
export function SideMark({ href }: { href: string }) {
  const raw = useSyncExternalStore(listen, read, () => "[]"), n = list(raw).filter((t) => t.page === href).length;
  if (!n) return null;
  return <><span key={n} aria-hidden className="ai-dissolve" /><span className="ml-auto flex items-center gap-1 rounded-full bg-surface-2 px-2 py-0.5 text-xs text-foreground"><Sparkles size={12} /> AI</span></>;
}

/** The row or card around a name. */
function rowsOf(main: HTMLElement, names: string[]) {
  const want = new Set(names.map((x) => x.trim().toLowerCase())), found = new Set<HTMLElement>();
  const words = document.createTreeWalker(main, NodeFilter.SHOW_TEXT); // the words themselves: a name may have a badge beside it
  for (let w = words.nextNode(); w; w = words.nextNode()) {
    const el = w.parentElement;
    if (!el?.offsetParent || el.tagName === "OPTION" || !want.has((w.textContent ?? "").trim().toLowerCase())) continue;
    let row: HTMLElement = el.closest<HTMLElement>("tr, li, article") ?? el;
    if (row === el) for (let p = el.parentElement; p && p !== main && p.offsetHeight < 260 && p.childElementCount < 12; p = p.parentElement) { row = p; if (/\bborder\b|rounded-/.test(p.className)) break; }
    found.add(row);
    if (found.size >= 12) break;
  }
  return [...found];
}

/** On the page itself: the changed lines come out of a coloured haze. */
export function AiMarks() {
  const path = usePathname();
  useEffect(() => {
    const mine = list(read()).filter((t) => t.page === path);
    if (!mine.length) return;
    const main = document.querySelector<HTMLElement>("main"), names = mine.flatMap((t) => t.names), left: HTMLElement[] = [];
    if (!main) return;
    let tries = 0, gone: ReturnType<typeof setTimeout> | undefined;
    const glow = (r: DOMRect, delay: number) => {
      const box = main.getBoundingClientRect(), g = document.createElement("div");
      g.className = "ai-dissolve"; g.setAttribute("aria-hidden", "true");
      Object.assign(g.style, { inset: "auto", left: `${r.left - box.left + main.scrollLeft}px`, top: `${r.top - box.top + main.scrollTop}px`, width: `${r.width}px`, height: `${r.height}px`, animationDelay: `${delay}ms` });
      main.appendChild(g); left.push(g);
    };
    const t = setInterval(() => { // the page may still be loading its rows
      const rows = names.length ? rowsOf(main, names) : [];
      if (!rows.length && ++tries < 12) return;
      clearInterval(t);
      if (rows.length) {
        rows[0].scrollIntoView({ block: "center" });
        rows.forEach((el, i) => {
          glow(el.getBoundingClientRect(), i * 90);
          if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) el.animate([{ opacity: 0.15, filter: "blur(7px)" }, { opacity: 1, filter: "blur(0)" }], { duration: 900, delay: i * 90, easing: "ease-out", fill: "backwards" });
        });
      } else if (main.firstElementChild) { const r = main.getBoundingClientRect(); glow(new DOMRect(r.left, r.top, main.clientWidth, Math.min(r.height, 180)), 0); }
      write(list(read()).filter((x) => x.page !== path)); // seen
      gone = setTimeout(() => left.forEach((g) => g.remove()), 5000);
    }, 250);
    return () => { clearInterval(t); clearTimeout(gone); left.forEach((g) => g.remove()); };
  }, [path]);
  return null;
}
