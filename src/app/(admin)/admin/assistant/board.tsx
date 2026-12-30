"use client";
import { useEffect, useRef, useState } from "react";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { changeOf, show, type Board as B } from "@/lib/ai/visuals";
import { cn } from "@/lib/utils";
import { Roll } from "./roll";

/** One row of buttons, one of them on: the light plate slides to it. */
export function Segments<T extends string>({ label, options, value, onChange }: { label: string; options: { key: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  const row = useRef<HTMLDivElement>(null), [plate, setPlate] = useState<{ x: number; w: number } | null>(null);
  const words = options.map((o) => o.label).join("|");
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const place = () => { const b = el.querySelector<HTMLElement>("[aria-pressed=true]"); if (b) setPlate({ x: b.offsetLeft, w: b.offsetWidth }); };
    const o = new ResizeObserver(place); o.observe(el); // also runs once at the start
    place();
    return () => o.disconnect();
  }, [value, words]);
  return (
    <div ref={row} role="group" aria-label={label} className="relative flex max-w-full overflow-x-auto rounded-xl bg-surface-2 p-1 scroll-thin">
      {plate && <span aria-hidden className="absolute inset-y-1 left-0 rounded-lg bg-surface shadow-sm transition-[transform,width] duration-300 ease-[cubic-bezier(.3,1.25,.4,1)] motion-reduce:transition-none" style={{ width: plate.w, transform: `translateX(${plate.x}px)` }} />}
      {options.map((o) => <button key={o.key} type="button" aria-pressed={o.key === value} onClick={() => onChange(o.key)} className={cn("ai-press relative min-h-9 shrink-0 whitespace-nowrap rounded-lg px-3 text-sm", o.key === value ? "font-semibold" : "text-muted hover:text-foreground")}>{o.label}</button>)}
    </div>
  );
}

/** All months (or weeks) under each other on one scale: choose what to compare, read down the list. */
export function Board({ b }: { b: B }) {
  const uneven = new Set(b.periods.map((p) => p.days)).size > 1, broken = b.periods.some((p) => !p.full);
  const [at, setAt] = useState<number | null>(null), [key, setKey] = useState(b.metrics[0].key), [by, setBy] = useState<"day" | "all">(broken ? "day" : "all");
  const m = b.metrics.find((x) => x.key === key) ?? b.metrics[0], split = !m.average && by === "day" && uneven;
  const of = (p: B["periods"][number]) => (split ? p.values[m.key] / p.days : p.values[m.key]);
  const vals = b.periods.map(of), max = Math.max(1, ...vals.map(Math.abs)), best = m.good === "down" ? -1 : vals.indexOf(Math.max(...vals));
  const say = (v: number) => show(m, m.money ? v : Math.round(v));
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segments label="What to compare" options={b.metrics} value={m.key} onChange={setKey} />
        {uneven && !m.average && <Segments label="Total or per day" options={[{ key: "day", label: "Per day" }, { key: "all", label: "Total" }]} value={by} onChange={setBy} />}
      </div>
      <ul className="mt-4 space-y-1" onMouseLeave={() => setAt(null)}>
        {b.periods.map((p, i) => {
          const v = vals[i], before = i ? vals[i - 1] : undefined, change = before === undefined ? undefined : changeOf(v, before), Icon = !change ? Minus : change > 0 ? ArrowUpRight : ArrowDownRight;
          const thin = b.unit === "month" && Math.min(p.days, b.periods[i - 1]?.days ?? 0) < 7; // one day says nothing about a month
          const fair = !thin && (split || m.average || (p.full && !!b.periods[i - 1]?.full)); // 11 days against a whole month would only mislead
          return (
            <li key={p.label} onMouseEnter={() => setAt(i)} className={cn("-mx-2 grid rounded-xl px-2 transition-[background-color,opacity] duration-200", at === i ? "bg-surface-2/60" : at !== null && "opacity-55", "grid-cols-[5.5rem_1fr_auto] items-center gap-x-3 py-1.5 sm:grid-cols-[6.5rem_1fr_7rem_4.5rem]")}>
              <span className="text-sm"><b className="block font-semibold">{p.label}</b><span className="block text-xs text-muted">{p.full ? `${p.days} days` : `only ${p.days} day${p.days > 1 ? "s" : ""}`}</span></span>
              <span className="h-7 rounded-lg bg-surface-2"><span className="block h-full rounded-lg transition-[width] duration-500 ease-out motion-reduce:transition-none" style={{ width: `${Math.max(v ? 1.5 : 0, (Math.abs(v) / max) * 100)}%`, background: v < 0 ? "var(--danger)" : i === best ? "var(--series-1)" : "color-mix(in srgb, var(--series-1) 55%, var(--surface-2))" }} /></span>
              <b className="text-right"><Roll value={say(v)} /></b>
              <span className={cn("col-start-3 flex items-center justify-end gap-0.5 text-sm font-semibold tabular-nums sm:col-start-4", !change || !fair ? "text-muted" : (change > 0) === (m.good === "up") ? "text-success" : "text-danger")}>{change === undefined || !fair ? (i ? <span title="Too few days to compare fairly">too few days</span> : "start") : <><Icon size={14} aria-hidden /><Roll value={`${change > 0 ? "+" : ""}${change}%`} /></>}</span>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-xs text-muted">{at !== null && b.periods[at] && !m.average && uneven ? <>{b.periods[at].label}: {say(b.periods[at].values[m.key])} in {b.periods[at].days} day{b.periods[at].days > 1 ? "s" : ""}. </> : null}The percentage is against the {b.unit} before{split ? ", per day" : ""}.</p>
    </>
  );
}
