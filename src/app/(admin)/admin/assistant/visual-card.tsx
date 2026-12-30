"use client";
import Link from "next/link";
import { useState } from "react";
import { ArrowDownRight, ArrowRight, ArrowUpRight, Minus } from "lucide-react";
import { show, type Chart, type Tile, type Visual } from "@/lib/ai/visuals";
import { cn } from "@/lib/utils";
import { Frame } from "./frame";
import { enterVisual } from "./motion";

function Change({ t }: { t: Tile }) {
  if (t.change === undefined) return null;
  const good = !t.good || !t.change ? null : (t.change > 0) === (t.good === "up");
  const Icon = t.change > 0 ? ArrowUpRight : t.change < 0 ? ArrowDownRight : Minus;
  return <span className={cn("flex items-center gap-0.5 font-bold", good === null ? "text-foreground" : good ? "text-success" : "text-danger")}><Icon size={14} />{t.change > 0 ? "+" : ""}{t.change}%</span>;
}
const A = "var(--series-1)", B = "color-mix(in srgb, var(--muted) 55%, transparent)";
const Key = ({ c, name }: { c: string; name: string }) => <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: c }} />{name}</span>;

/** Columns stand on zero; a loss hangs below it. Point at a column to read it. */
function Columns({ c }: { c: Chart }) {
  const [at, setAt] = useState<number | null>(null);
  const all = c.points.flatMap((p) => [p.a, p.b ?? 0]), hi = Math.max(0, ...all), lo = Math.min(0, ...all), size = hi - lo || 1;
  const best = c.points.reduce((x, p, i) => (p.a > c.points[x].a ? i : x), 0), p = c.points[at ?? best];
  const bar = (v: number, color: string) => (
    <span className="relative h-full w-full max-w-5">
      <span data-bar="y" className={cn("absolute inset-x-0", v >= 0 ? "origin-bottom rounded-t" : "origin-top rounded-b")} style={{ background: color, height: `${(Math.abs(v) / size) * 100}%`, ...(v >= 0 ? { bottom: `${(-lo / size) * 100}%` } : { top: `${(hi / size) * 100}%` }) }} />
    </span>
  );
  const every = Math.ceil(c.points.length / 8);
  return (
    <>
      <p className="mb-2 text-sm" aria-live="off"><span className="text-muted">{at === null ? "Highest: " : ""}{p.label} </span><b className="tabular-nums">{show(c, p.a)}</b>{p.b !== undefined && <span className="tabular-nums text-muted"> against {show(c, p.b)}</span>}</p>
      <div className="relative flex h-32 items-stretch" onMouseLeave={() => setAt(null)}>
        <span aria-hidden className="absolute inset-x-0 border-t border-border" style={{ bottom: `${(-lo / size) * 100}%` }} />
        {c.points.map((x, i) => (
          <button key={i} type="button" onMouseEnter={() => setAt(i)} onFocus={() => setAt(i)} onBlur={() => setAt(null)} onClick={() => setAt(i)} aria-label={`${x.label}: ${show(c, x.a)}${x.b !== undefined ? ` against ${show(c, x.b)}` : ""}`}
            className={cn("relative flex min-w-0 flex-1 justify-center gap-0.5 rounded px-px", at !== null && at !== i && "opacity-50")}>
            {bar(x.a, A)}{x.b !== undefined && bar(x.b, B)}
          </button>
        ))}
      </div>
      <div aria-hidden className="mt-1 flex text-[11px] text-muted">{c.points.map((x, i) => <span key={i} className="min-w-0 flex-1 overflow-visible whitespace-nowrap text-center">{i % every === 0 ? x.label : ""}</span>)}</div>
    </>
  );
}
function Bars({ c }: { c: Chart }) {
  const max = Math.max(1, ...c.points.flatMap((p) => [p.a, p.b ?? 0]));
  const bar = (v: number, color: string) => (
    <div className="flex items-center gap-2"><span data-bar="x" className="h-3 origin-left rounded-r" style={{ background: color, width: `${(Math.max(0, v) / max) * 70}%`, minWidth: v > 0 ? 2 : 0 }} /><span className="text-xs font-semibold tabular-nums">{show(c, v)}</span></div>
  );
  return <ul className="space-y-2.5">{c.points.map((p, i) => <li key={i}><p className="mb-1 truncate text-xs text-muted">{p.label}</p><div className="space-y-0.5">{bar(p.a, A)}{p.b !== undefined && bar(p.b, B)}</div></li>)}</ul>;
}

/** Dashboard-style cards and charts for one part of an answer. `still`: it already came in while the assistant was working. */
export function VisualCard({ v, still }: { v: Visual; still?: boolean }) {
  return (
    <Frame ref={still ? undefined : enterVisual} aria-label={`${v.title}, ${v.period}`}
      footer={<><span className="min-w-0 flex-1 text-muted">{v.note ?? "From the shop's records"}</span><Link href={v.href} className="flex min-h-9 items-center gap-1.5 font-semibold hover:text-brand">Open <ArrowRight size={16} /></Link></>}>
      <div className="mb-3 flex flex-wrap items-baseline gap-x-2">
        <h2 className="font-bold">{v.title}</h2>
        <p className="text-sm text-muted">{v.period}{v.against && ` against ${v.against}`}</p>
      </div>
      {v.tiles.length > 0 && <div className={cn("grid gap-2", v.tiles.length === 4 ? "grid-cols-2 xl:grid-cols-4" : "[grid-template-columns:repeat(auto-fit,minmax(9.5rem,1fr))]")}>
        {v.tiles.map((t) => (
          <div key={t.label} data-tile className="rounded-xl bg-surface-2 p-3">
            <p className="text-xs text-muted">{t.label}</p>
            <p className="mt-1 text-xl font-bold">{t.value}</p>
            {(t.change !== undefined || t.note) && <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted"><Change t={t} />{t.note}</p>}
          </div>
        ))}
      </div>}
      {v.charts.map((c) => (
        <div key={c.title} className="mt-5">
          <div className="mb-2 flex flex-wrap items-center gap-x-4 text-xs"><h3 className="text-sm font-semibold">{c.title}</h3>{c.names[1] && <><Key c={A} name={c.names[0]} /><Key c={B} name={c.names[1]} /></>}</div>
          {c.kind === "columns" ? <Columns c={c} /> : <Bars c={c} />}
        </div>
      ))}
    </Frame>
  );
}
