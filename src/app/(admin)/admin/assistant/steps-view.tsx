"use client";
import Link from "next/link";
import { useState } from "react";
import { ArrowRight, Check, ChevronDown, CircleCheck, LoaderCircle, TriangleAlert } from "lucide-react";
import type { Preview, Step } from "@/lib/ai/steps";
import { cn } from "@/lib/utils";
import { Fold, Ring, ThinkingPill } from "./frame";
import { enterPreview, enterStep } from "./motion";
import { VisualCard } from "./visual-card";

/** A small window onto the page the figures came from. */
function Glimpse({ p }: { p: Preview }) {
  return (
    <div ref={enterPreview} className="mt-2 overflow-hidden rounded-xl border border-border bg-background">
      {!!p.facts.length && <dl className="grid grid-cols-2 gap-x-4 gap-y-2 p-3 sm:grid-cols-3">{p.facts.map(([k, v]) => <div key={k} data-row className="min-w-0"><dt className="truncate text-xs text-muted">{k}</dt><dd className="truncate text-sm font-semibold tabular-nums">{v}</dd></div>)}</dl>}
      {!!p.rows.length && (
        <table className={cn("w-full table-fixed text-xs", !!p.facts.length && "border-t border-border")}>
          <thead><tr>{p.columns.map((c) => <th key={c} className="truncate px-3 py-2 text-left font-medium text-muted">{c}</th>)}</tr></thead>
          <tbody>{p.rows.map((r, i) => <tr key={i} data-row className="border-t border-border">{r.map((c, k) => <td key={k} title={c} className="truncate px-3 py-2 tabular-nums">{c}</td>)}</tr>)}</tbody>
        </table>
      )}
      {p.more > 0 && <p className="border-t border-border px-3 py-2 text-xs text-muted">and {p.more} more</p>}
    </div>
  );
}

const pageOf = (s: Step) => s.label.split(":")[0];

function StepRow({ step, open, active, onToggle, onPoint }: { step: Step; open: boolean; active: boolean; onToggle: () => void; onPoint: () => void }) {
  const running = step.state === "run", failed = step.state === "error";
  return (
    <li ref={enterStep}>
      <button type="button" onMouseEnter={onPoint} onFocus={onPoint} onClick={() => { onPoint(); if (step.preview) onToggle(); }} aria-expanded={step.preview ? open : undefined} className={cn("flex min-h-10 w-full items-center gap-3 rounded-xl px-2 text-left text-sm transition-colors", active && "bg-surface-2")}>
        <span className={cn("grid size-5 shrink-0 place-items-center rounded-full", running ? "text-brand" : failed ? "bg-warn/20 text-warn" : "bg-foreground text-background")}>
          {running ? <LoaderCircle size={18} className="animate-spin motion-reduce:animate-none" /> : failed ? <TriangleAlert size={12} /> : <Check size={12} strokeWidth={3.5} />}
        </span>
        <span className={cn("min-w-0 flex-1 truncate", running && "ai-shimmer-text font-medium")}>{step.label}{step.detail && <span className="text-muted"> · {step.detail}</span>}</span>
        {step.found && <span className="max-w-[45%] shrink-0 truncate font-medium tabular-nums">{step.found}</span>}
        <ChevronDown size={16} className={cn("shrink-0 text-muted transition-transform", open && "rotate-180", !step.preview && "invisible")} />
      </button>
      {running ? <div aria-hidden className="ai-shimmer mb-1 ml-9 h-8 rounded-xl" /> : open && step.preview && <div className="mb-2 ml-9 mr-2"><Glimpse p={step.preview} /></div>}
    </li>
  );
}

/** What was looked at for one answer. Closed it is one line; opened, a tick per step. Pointing at a step shows its page and period below, and "Open" goes there. */
export function Steps({ steps, live }: { steps: Step[]; live?: boolean }) {
  const [open, setOpen] = useState(!!live), [shown, setShown] = useState<string | null>(null), [at, setAt] = useState<string | null>(null);
  const done = steps.filter((s) => s.state !== "run").length, bad = steps.some((s) => s.state === "error"), pages = [...new Set(steps.map(pageOf))];
  const latest = live ? steps.findLast((s) => s.preview && !s.visual)?.id : null, point = steps.find((s) => s.id === at);
  const target = point ?? steps.find((s) => s.visual) ?? steps.find((s) => s.href), when = steps.find((s) => s.detail)?.detail;
  return (
    <section aria-label="Where the answer comes from" className="ai-frame w-full rounded-3xl p-1 shadow-sm" onMouseLeave={() => setAt(null)}>
      <div className="rounded-[1.25rem] border border-border bg-surface p-2 shadow-sm">
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center gap-3 rounded-xl p-2 text-left">
          <Ring done={done} total={steps.length} />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-bold">{pages.join(", ")}</span>
            <span className="mt-0.5 flex items-center gap-2 text-sm">
              <span className={cn("flex shrink-0 items-center gap-1.5 rounded-md px-2 py-0.5 font-semibold", live ? "ai-tint-1" : "bg-success/15 text-success")}>{live ? <LoaderCircle size={14} className="animate-spin motion-reduce:animate-none" /> : <CircleCheck size={14} />}{live ? "Working" : "Done"}</span>
              <span className="truncate text-muted">{when}</span>
            </span>
          </span>
          <ChevronDown size={16} className={cn("shrink-0 text-muted transition-transform", open && "rotate-180")} />
        </button>
        <Fold open={open}><ol className="mx-1 mt-1 space-y-0.5 border-t border-border pt-2">{steps.map((s) => <StepRow key={s.id} step={s} open={(shown ?? latest) === s.id} active={at === s.id} onPoint={() => setAt(s.id)} onToggle={() => setShown(shown === s.id ? null : s.id)} />)}</ol></Fold>
      </div>
      <Fold open={open}>
        <div className="flex min-h-11 items-center gap-2 px-4 py-1 text-sm">
          <span className="min-w-0 flex-1 truncate text-muted">{point ? <>Page: <b className="font-semibold text-foreground">{pageOf(point)}</b></> : live ? `${done} of ${steps.length} done` : bad ? "Done, some parts could not be read" : "All done"}</span>
          {target?.href && !live && <Link href={target.href} className="flex min-h-9 shrink-0 items-center gap-1.5 font-semibold hover:text-brand">Open <ArrowRight size={16} /></Link>}
        </div>
      </Fold>
    </section>
  );
}

/** While it works: each place it reads appears live, with what it found there. */
export function Thinking({ steps, writing }: { steps: Step[]; writing: boolean }) {
  const running = steps.find((s) => s.state === "run");
  return (
    <div className="w-full space-y-3" role="status">
      <ThinkingPill label={running ? `Analysing ${running.label.split(":")[0]}` : writing ? "Comparing the figures" : "Thinking"} />
      {!!steps.length && <Steps steps={steps} live />}
      {steps.map((s) => s.visual && <VisualCard key={s.id} v={s.visual} />)}
      {!running && <div aria-hidden className="space-y-2">{["w-11/12", "w-4/5", "w-3/5"].map((w) => <div key={w} className={cn("ai-shimmer h-3.5 rounded-full", w)} />)}</div>}
    </div>
  );
}
