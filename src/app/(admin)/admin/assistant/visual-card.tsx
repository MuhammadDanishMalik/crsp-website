"use client";
import Link from "next/link";
import { useState } from "react";
import { ArrowDownRight, ArrowRight, ArrowUpRight, Minus } from "lucide-react";
import { show, type Chart, type Tile, type Visual } from "@/lib/ai/visuals";
import { cn } from "@/lib/utils";
import { Board, Segments } from "./board";
import { Frame } from "./frame";
import { enterVisual } from "./motion";
import { PlanCard } from "./plan-card";
import { Roll } from "./roll";

function Change({ t }: { t: Tile }) {
  if (t.change === undefined) return null;
  const good = !t.good || !t.change ? null : (t.change > 0) === (t.good === "up");
  const Icon = t.change > 0 ? ArrowUpRight : t.change < 0 ? ArrowDownRight : Minus;
  return <span className={cn("flex items-center gap-0.5 font-bold", good === null ? "text-foreground" : good ? "text-success" : "text-danger")}><Icon size={14} /><Roll value={`${t.change > 0 ? "+" : ""}${t.change}%`} /></span>;
}
const A = "var(--series-1)", B = "color-mix(in srgb, var(--muted) 55%, transparent)";
const Key = ({ c, name }: { c: string; name: string }) => <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: c }} />{name}</span>;

/** Columns stand on zero; a loss hangs below it. Slide a finger or the mouse over them: the figure rolls along. */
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
      <p className="mb-2 text-sm" aria-live="off"><span className="text-muted">{at === null ? "Highest: " : ""}{p.label} </span><b><Roll value={show(c, p.a)} /></b>{p.b !== undefined && <span className="tabular-nums text-muted"> against {show(c, p.b)}</span>}</p>
      <div className="relative flex h-32 touch-pan-y items-stretch" onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(Math.min(c.points.length - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * c.points.length)))); }} onPointerLeave={() => setAt(null)}>
        <span aria-hidden className="absolute inset-x-0 border-t border-border" style={{ bottom: `${(-lo / size) * 100}%` }} />
        {c.points.map((x, i) => (
          <button key={i} type="button" onFocus={() => setAt(i)} onBlur={() => setAt(null)} onClick={() => setAt(i)} aria-label={`${x.label}: ${show(c, x.a)}${x.b !== undefined ? ` against ${show(c, x.b)}` : ""}`}
            className={cn("relative flex min-w-0 flex-1 justify-center gap-0.5 rounded px-px transition-opacity duration-150", at !== null && at !== i && "opacity-40")}>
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
    <div className="flex items-center gap-2"><span data-bar="x" className="h-3 origin-left rounded-r" style={{ background: color, width: `${(Math.max(0, v) / max) * 70}%`, minWidth: v > 0 ? 2 : 0 }} /><Roll value={show(c, v)} className="text-xs font-semibold" /></div>
  );
  return <ul className="space-y-2.5">{c.points.map((p, i) => <li key={i}><p className="mb-1 truncate text-xs text-muted">{p.label}</p><div className="space-y-0.5">{bar(p.a, A)}{p.b !== undefined && bar(p.b, B)}</div></li>)}</ul>;
}

/** Inside the answer card: no second card around it. */
const Plain = ({ footer, children, ...rest }: React.ComponentProps<"section"> & { footer?: React.ReactNode }) => { void footer; return <section {...rest} className="rounded-2xl border border-border p-3 sm:p-4">{children}</section>; };

/** Dashboard-style cards and charts for one part of an answer. `still`: it already came in while the assistant was working. */
export const VisualCard = (p: { v: Visual; still?: boolean; bare?: boolean }) => (p.v.plan ? <PlanCard v={p.v} still={p.still} /> : <Figures {...p} />);
function Figures({ v, still, bare }: { v: Visual; still?: boolean; bare?: boolean }) {
  const [open, setOpen] = useState(0), many = v.charts.length > 1, shown = v.board ? [] : many ? [v.charts[open] ?? v.charts[0]] : v.charts;
  const Box = bare ? Plain : Frame;
  return (
    <Box ref={still ? undefined : enterVisual} aria-label={`${v.title}, ${v.period}`}
      footer={<><span className="min-w-0 flex-1 text-muted">{v.note ?? "From the shop's records"}</span><Link href={v.href} className="flex min-h-9 items-center gap-1.5 font-semibold hover:text-brand">Open <ArrowRight size={16} /></Link></>}>
      <div className="mb-3 flex flex-wrap items-baseline gap-x-2">
        <h2 className="font-bold">{v.title}</h2>
        <p className="text-sm text-muted">{v.period}{v.against && ` against ${v.against}`}</p>
      </div>
      {v.tiles.length > 0 && <div className={cn("grid gap-2", v.tiles.length === 4 ? "grid-cols-2 xl:grid-cols-4" : "[grid-template-columns:repeat(auto-fit,minmax(9.5rem,1fr))]")}>
        {v.tiles.map((t) => (
          <div key={t.label} data-tile className="rounded-xl bg-surface-2 p-3 ring-1 ring-transparent transition-shadow duration-200 hover:shadow-lg hover:ring-border">
            <p className="text-xs text-muted">{t.label}</p>
            <p className="mt-1 text-xl font-bold"><Roll value={t.value} /></p>
            {(t.change !== undefined || t.note) && <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted"><Change t={t} />{t.note}</p>}
          </div>
        ))}
      </div>}
      {v.board && <Board b={v.board} />}
      {many && !v.board && <div className="mt-4"><Segments label="Chart" options={v.charts.map((c, i) => ({ key: String(i), label: c.title }))} value={String(open)} onChange={(k) => setOpen(Number(k))} /></div>}
      {shown.map((c) => (
        <div key={c.title} className={many ? "mt-3" : "mt-5"}>
          <div className="mb-2 flex flex-wrap items-center gap-x-4 text-xs">{!many && <h3 className="text-sm font-semibold">{c.title}</h3>}{c.names[1] && <><Key c={A} name={c.names[0]} /><Key c={B} name={c.names[1]} /></>}</div>
          {c.kind === "columns" ? <Columns c={c} /> : <Bars c={c} />}
        </div>
      ))}
    </Box>
  );
}
