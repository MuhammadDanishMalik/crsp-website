"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, Check, MousePointer2 } from "lucide-react";
import type { Touched } from "@/lib/ai/touched";
import { cn } from "@/lib/utils";

const SIDE = ["Dashboard", "Orders Record", "Menu", "Recipes", "Inventory", "Daily Sadqa", "Purchasing", "Expenses", "Settings"];
/** The website is no page of the sidebar: it takes the last place in the film. */
const sideOf = (t: Touched) => (SIDE.includes(t.label) ? SIDE : [...SIDE.slice(0, -1), t.label]);
/** When each part of the little film starts, in ms: move to the page's name, click, page opens, move to the line, click, change shows, done. */
const TIMES = [400, 1500, 1900, 2900, 3400, 4700];

/** A small screen that shows where the saved change was made. It is drawn from the saved change, and appears only after the shop's records have it. */
export function Replay({ t, lines, play }: { t: Touched; lines: string[]; play: boolean }) {
  const [at, setAt] = useState(play ? 0 : TIMES.length);
  const [seen, setSeen] = useState(false);
  const box = useRef<HTMLDivElement>(null), link = useRef<HTMLSpanElement>(null), row = useRef<HTMLDivElement>(null);
  const [spot, setSpot] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => { // the film waits until it is in front of the person
    const el = box.current;
    if (!play || !el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    const o = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { setSeen(true); o.disconnect(); } }, { threshold: 0.6 });
    o.observe(el);
    return () => o.disconnect();
  }, [play]);
  useEffect(() => {
    if (!play || !seen) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const all = calm ? [setTimeout(() => setAt(TIMES.length), 0)] : TIMES.map((ms, i) => setTimeout(() => setAt(i + 1), ms));
    return () => all.forEach(clearTimeout);
  }, [play, seen]);
  useEffect(() => { // the pointer goes to the real place of the thing, whatever the width
    const to = at >= 4 ? row.current : at >= 1 ? link.current : null, b = box.current?.getBoundingClientRect();
    if (!to || !b) return;
    const r = to.getBoundingClientRect(), id = requestAnimationFrame(() => setSpot({ x: r.left - b.left + Math.min(r.width * 0.7, 120), y: r.top - b.top + r.height * 0.55 }));
    return () => cancelAnimationFrame(id);
  }, [at]);
  const open = at >= 3, changed = at >= 5, done = at >= 6, click = at === 2 || at === 5;
  const one = t.names.length === 1 && !lines[0]?.includes(t.names[0]) ? t.names[0] : null; // one thing: its name, and what happened to it
  const shown = one ? lines.slice(0, 1) : lines.slice(0, 4), more = one ? 0 : lines.length - shown.length;
  return (
    <div className="mt-4 border-t border-border pt-4">
      <div ref={box} aria-hidden className="relative flex h-60 overflow-hidden rounded-2xl border border-border bg-background text-xs">
        <div className="w-28 shrink-0 space-y-0.5 border-r border-border bg-surface p-2 sm:w-32">
          {sideOf(t).map((x) => <span key={x} ref={x === t.label ? link : undefined} className={cn("relative block truncate rounded-md px-2 py-1 text-muted", x === t.label && at >= 2 && "bg-surface-2 font-semibold text-foreground")}>{x}{x === t.label && at >= 2 && at < 6 && <span className="ai-dissolve" />}</span>)}
        </div>
        <div className="min-w-0 flex-1 p-3">
          <p className="text-sm font-bold">{open ? t.label : "AI Assistant"}</p>
          {open ? (
            <div className="mt-3 space-y-1.5">
              <div ref={row} className="relative">
                {changed ? shown.map((l, i) => <div key={i} className={cn("ai-appear relative mb-1.5 rounded-lg border border-border bg-surface px-2.5 py-2 tabular-nums", t.did === "removed" && "text-muted line-through")} style={{ animationDelay: `${i * 120}ms` }}>{/* eslint-disable-next-line @next/next/no-img-element -- one small photo of this shop */}
                {t.image && i === 0 && <img src={t.image} alt="" className="mb-2 h-24 w-full rounded-md object-cover" />}<span className="line-clamp-2" dir="auto">{one && <b className="block text-sm">{one}</b>}{l}</span>{play && <span className="ai-dissolve" style={{ animationDelay: `${i * 120}ms` }} />}</div>)
                  : <div className="h-8 rounded-lg border border-dashed border-border bg-surface" />}
              </div>
              {changed && more > 0 && <p className="px-1 text-muted">and {more} more</p>}
              {!changed && [70, 55, 62].map((w) => <div key={w} className="flex h-8 items-center rounded-lg border border-border bg-surface px-2.5"><span className="h-2 rounded-full bg-surface-2" style={{ width: `${w}%` }} /></div>)}
            </div>
          ) : <div className="mt-3 space-y-2">{[80, 60, 72].map((w) => <span key={w} className="block h-2 rounded-full bg-surface-2" style={{ width: `${w}%` }} />)}</div>}
        </div>
        {spot && !done && <span className="absolute left-0 top-0 transition-transform duration-700 ease-out" style={{ transform: `translate(${spot.x}px, ${spot.y}px)` }}>{click && <span className="ai-click" />}<MousePointer2 size={18} className="relative fill-foreground text-background" /></span>}
      </div>
      <div className="mt-2 flex min-h-11 items-center gap-2 text-sm">
        <span className="flex flex-1 items-center gap-2 text-muted"><Check size={16} className="text-success" /> Saved in {t.label}</span>
        <Link href={t.page} className="flex min-h-11 items-center gap-1.5 rounded-xl px-2 font-semibold hover:bg-surface-2">Open {t.label} <ArrowRight size={16} /></Link>
      </div>
    </div>
  );
}
