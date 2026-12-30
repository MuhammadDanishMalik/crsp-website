"use client";
import { useState } from "react";
import { CalendarDays, CircleCheckBig, Target } from "lucide-react";
import { rupees, type Plan, type Visual } from "@/lib/ai/visuals";
import { cn } from "@/lib/utils";
import { Segments } from "./board";
import { enterVisual } from "./motion";
import { Roll } from "./roll";

const Head = ({ children }: { children: React.ReactNode }) => <h3 className="text-sm font-semibold">{children}</h3>;

/** What is in the deal, what it costs the guest, and what is left for the shop. */
function Offer({ o }: { o: Plan["offers"][number] }) {
  const facts = [
    { label: "Guest saves", value: o.saves > 0 ? rupees(o.saves) : "Nothing", note: o.saves > 0 ? `${o.off}% off` : "not cheaper than apart", bad: o.saves <= 0 },
    ...(o.cost !== undefined ? [{ label: "Food cost", value: rupees(o.cost), note: `${o.foodPct}% of the price`, bad: o.foodPct! > 50 }, { label: "Left after food", value: rupees(o.left!), note: "per deal sold", bad: o.left! <= 0 }] : []),
  ];
  return (
    <div className="mt-3 overflow-hidden rounded-2xl border border-border">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1 bg-surface-2 p-4">
        <p className="min-w-0 font-semibold" dir="auto">{o.name}</p>
        <p className="flex items-baseline gap-2"><s className="text-sm tabular-nums text-muted">{rupees(o.apart)}</s><b className="text-2xl"><Roll value={rupees(o.price)} /></b></p>
      </div>
      <ul className="divide-y divide-border px-4">{o.items.map((i) => <li key={i.name} className="flex items-center gap-3 py-2.5 text-sm"><span className="grid h-6 min-w-8 place-items-center rounded-md bg-surface-2 px-1.5 text-xs font-semibold tabular-nums">{i.qty}×</span><span className="min-w-0 flex-1">{i.name}</span><span className="tabular-nums text-muted">{rupees(i.price)}</span></li>)}</ul>
      <dl className={cn("grid border-t border-border", facts.length > 1 ? "grid-cols-3 divide-x divide-border" : "grid-cols-1")}>{facts.map((f) => <div key={f.label} className="min-w-0 p-3 sm:px-4"><dt className="text-xs text-muted">{f.label}</dt><dd className={cn("mt-0.5 font-bold", f.bad && "text-danger")}><Roll value={f.value} /></dd><dd className="text-xs text-muted">{f.note}</dd></div>)}</dl>
    </div>
  );
}

/** A plan to act on: the aim, the offer with its money, who does what and when, and how to see that it works. */
export function PlanCard({ v, still }: { v: Visual; still?: boolean }) {
  const p = v.plan!, [at, setAt] = useState(0), offer = p.offers[at] ?? p.offers[0];
  return (
    <section ref={still ? undefined : enterVisual} aria-label={`Plan: ${v.title}`} className="space-y-5 rounded-2xl border border-border p-4">
      <header>
        <h2 className="text-lg font-bold leading-snug" dir="auto">{v.title}</h2>
        {p.when && <p className="mt-1.5 flex items-center gap-1.5 text-sm text-muted"><CalendarDays size={15} className="shrink-0" /><span dir="auto">{p.when}</span></p>}
        <p className="mt-3 flex gap-2.5 text-sm leading-relaxed"><Target size={16} className="mt-0.5 shrink-0 text-muted" /><span dir="auto">{p.goal}</span></p>
      </header>
      {offer && <div>
        {p.offers.length > 1 ? <Segments label="Offers" options={p.offers.map((o, i) => ({ key: String(i), label: o.name }))} value={String(at)} onChange={(k) => setAt(Number(k))} /> : <Head>The deal</Head>}
        <Offer o={offer} />
      </div>}
      {p.steps.length > 0 && <div><Head>What to do</Head>
        <ol className="mt-3">{p.steps.map((s, i) => (
          <li key={i} data-tile className="relative flex gap-3 pb-4 last:pb-0">
            {i < p.steps.length - 1 && <span aria-hidden className="absolute bottom-0 left-3 top-7 w-px bg-border" />}
            <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-lg bg-surface-2 text-xs font-semibold tabular-nums">{i + 1}</span>
            <div className="min-w-0 flex-1"><p className="text-xs font-medium text-muted" dir="auto">{[s.when, s.who].filter(Boolean).join(" · ")}</p><p className="mt-0.5 text-sm leading-relaxed" dir="auto">{s.what}</p></div>
          </li>))}</ol></div>}
      {p.checks.length > 0 && <div><Head>How to see that it works</Head><ul className="mt-2.5 space-y-2">{p.checks.map((c) => <li key={c} className="flex gap-2.5 text-sm leading-relaxed"><CircleCheckBig size={16} className="mt-0.5 shrink-0 text-muted" /><span dir="auto">{c}</span></li>)}</ul></div>}
      {v.note && <p className="border-t border-border pt-3 text-xs text-muted">{v.note}</p>}
    </section>
  );
}
