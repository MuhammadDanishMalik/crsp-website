"use client";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { ArrowRight, Check, ChevronRight, LoaderCircle, Sparkles, Split, TriangleAlert } from "lucide-react";
import type { Preview, Step } from "@/lib/ai/steps";
import type { Visual } from "@/lib/ai/visuals";
import { cn } from "@/lib/utils";
import { Fold, Lights } from "./frame";
import { enterPreview, enterStep } from "./motion";
import { Roll } from "./roll";
import { VisualCard } from "./visual-card";

/** A step, with how long it took (measured on this device). */
export type Timed = Step & { ms?: number };

/** A small window onto the page the figures came from. */
function Glimpse({ p }: { p: Preview }) {
  return (
    <div ref={enterPreview} className="overflow-hidden rounded-xl border border-border bg-background">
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

const secs = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
const Tick = ({ bad }: { bad?: boolean }) => <span className={cn("ai-tick grid size-5 shrink-0 place-items-center rounded-full text-white", bad ? "bg-warn" : "bg-success")}>{bad ? <TriangleAlert size={11} /> : <Check size={12} strokeWidth={3.5} />}</span>;
/** The clock while it works. */
function Clock({ from }: { from: number }) {
  const [now, setNow] = useState(from);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 200); return () => clearInterval(t); }, []);
  return <>{secs(Math.max(0, now - from))}</>;
}

/** One place that was looked at: a branch off the line, what it is, how long it took, what was found. */
function Branch({ step, open, onToggle }: { step: Timed; open: boolean; onToggle: () => void }) {
  const running = step.state === "run", failed = step.state === "error", own = step.label === "Searching the records" && step.detail;
  return (
    <li ref={enterStep} className="relative pb-3 pl-9">
      <span aria-hidden className={cn("ai-branch absolute left-[9px] top-[-6px] h-[26px] w-5 rounded-bl-xl border-b-2 border-l-2", running ? "border-muted" : failed ? "border-warn" : "border-success")} />
      <button type="button" onClick={onToggle} disabled={!step.preview} aria-expanded={step.preview ? open : undefined} className="group flex min-h-10 w-full items-center gap-3 rounded-lg pr-1 text-left enabled:hover:bg-surface-2">
        {running ? <LoaderCircle size={20} className="shrink-0 animate-spin text-muted motion-reduce:animate-none" /> : <Tick bad={failed} />}
        <span className={cn("min-w-0 flex-1 truncate text-sm font-medium", running && "ai-shimmer-text")}>{own || step.label}{!own && step.detail && <span className="font-normal text-muted"> {step.detail}</span>}</span>
        {step.ms !== undefined && <span className="shrink-0 font-mono text-xs text-muted">{secs(step.ms)}</span>}
        <ChevronRight size={16} className={cn("shrink-0 text-muted transition-transform", open && "rotate-90", !step.preview && "invisible")} />
      </button>
      {!running && step.found && <p className={cn("truncate pl-8 text-sm tabular-nums", failed ? "text-warn" : "text-success")}>{step.found}</p>}
      {step.preview && <Fold open={open}><div className="pl-8 pt-2">{open && <Glimpse p={step.preview} />}</div></Fold>}
    </li>
  );
}

/** Words that ask for a plan: its outline can stand there from the start. */
const wantsPlan = (q: string) => /\bplan\b|strateg|campaign|\b(new|nayi|naya|nai|strong|special)\b.{0,20}\b(deal|offer)\b|\b(deal|offer)\b.{0,12}\b(bana|do\b|suggest)|پلان|منصوب|प्लान/i.test(q);
/** The plan before it is there: the same shape, so nothing jumps when it comes in. */
function PlanOutline({ stage }: { stage: 0 | 1 | 2 }) {
  const line = (w: string) => <div className={cn("ai-shimmer h-3 rounded-full", w)} />;
  return (
    <div className="relative mb-4 space-y-5 rounded-2xl border border-border bg-surface p-4 sm:ml-8">
      <ol className="flex flex-wrap gap-x-5 gap-y-2 text-xs">{["Reading the records", "Working out the plan", "Plan ready"].map((s, i) => <li key={s} className={cn("flex items-center gap-1.5", i === stage ? "font-semibold" : "text-muted")}>{i < stage ? <Check size={14} className="text-success" /> : i === stage ? <LoaderCircle size={14} className="animate-spin motion-reduce:animate-none" /> : <span className="size-3.5 rounded-full border border-border" />}{s}</li>)}</ol>
      <div aria-hidden className="space-y-5"><div className="space-y-2.5"><div className="ai-shimmer h-5 w-1/2 rounded-full" />{line("w-11/12")}</div>
        <div className="ai-shimmer h-24 rounded-2xl" />
        <div className="space-y-4">{["w-4/5", "w-3/5", "w-2/3"].map((w) => <div key={w} className="flex gap-3"><div className="ai-shimmer size-6 rounded-lg" /><div className="flex-1 space-y-2 pt-1">{line("w-1/5")}{line(w)}</div></div>)}</div></div>
    </div>
  );
}

/** One question from start to end in a single card: what was asked, where it looked, the figures, the answer. */
export function Run({ question, files, steps, visuals, live, writing, began, ms, bad, answer, action }: { question: string; files?: string[]; steps: Timed[]; visuals: Visual[]; live?: boolean; writing?: boolean; began?: number; ms?: number; bad?: boolean; answer?: ReactNode; action?: ReactNode }) {
  const [shown, setShown] = useState<string | null>(null), [all, setAll] = useState(false), [slow, setSlow] = useState(false);
  useEffect(() => { if (!live) return; const t = setTimeout(() => setSlow(true), 15_000); return () => clearTimeout(t); }, [live]);
  const places = new Set(steps.map((s) => s.label)).size, running = steps.find((s) => s.state === "run");
  const planned = visuals.some((v) => v.plan), outline = !!live && !planned && (wantsPlan(question) || running?.label === "Putting the plan together");
  const list = all || (!planned && (live || steps.length <= 4)) ? steps : planned ? [] : steps.slice(0, 3), href = steps.find((s) => s.visual)?.href ?? steps.find((s) => s.href)?.href;
  const say = running ? running.label.split(":")[0] : writing ? "Writing the answer" : live ? (slow ? "Still working, a big question can take up to a minute" : "Thinking it through") : places ? `Looked in ${places} ${places > 1 ? "places" : "place"}` : "Answered directly";
  return (
    <section aria-label={live ? "Working on the answer" : "Answer"} role={live ? "status" : undefined} className="ai-frame w-full rounded-[1.75rem] p-1.5 shadow-sm">
      <header className="flex items-center gap-3 px-3 pb-3 pt-2.5">
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-black text-white ring-1 ring-white/10">{live ? <Lights /> : <Sparkles size={18} />}</span>
        <span className="min-w-0 flex-1"><b className="block truncate font-semibold">AI Assistant</b><span className={cn("block truncate text-sm", live ? "ai-shimmer-text" : "text-muted")}>{say}</span></span>
        <span className={cn("flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-sm font-medium", live ? "border-border bg-surface text-muted" : bad ? "border-danger/40 bg-danger/10 text-danger" : "border-success/40 bg-success/10 text-success")}>{live ? <LoaderCircle size={14} className="animate-spin motion-reduce:animate-none" /> : bad ? <TriangleAlert size={14} /> : <Check size={14} />}{live ? "Working" : bad ? "Stopped" : "Done"}</span>
      </header>
      <div className="rounded-[1.4rem] border border-border bg-surface p-4 shadow-sm">
        <div className="relative">
          {(steps.length > 0 || live || answer) && <span aria-hidden className="absolute bottom-3 left-[9px] top-5 w-0.5 rounded-full bg-border" />}
          <div className="relative flex gap-3 pb-3"><span aria-hidden className="grid size-5 shrink-0 place-items-center bg-surface"><span className="size-2.5 rounded-full bg-foreground" /></span><p dir="auto" className="min-w-0 flex-1 whitespace-pre-wrap break-words font-medium leading-5">{question}{!!files?.length && <span className="mt-1 block text-sm font-normal text-muted">{files.join(", ")}</span>}</p></div>
          {steps.length > 0 && <p className="relative flex items-center gap-3 pb-4 text-sm text-muted"><span aria-hidden className="grid size-5 shrink-0 place-items-center bg-surface"><Split size={15} className="rotate-180" /></span>{steps.length === 1 ? "One place to look" : `${steps.length} things to look up`}</p>}
          {list.length > 0 && <ol>{list.map((s) => <Branch key={s.id} step={s} open={shown === s.id} onToggle={() => setShown(shown === s.id ? null : s.id)} />)}</ol>}
          {list.length < steps.length && <button type="button" onClick={() => setAll(true)} className="relative mb-3 ml-9 min-h-9 rounded-lg px-2 text-sm font-medium text-muted hover:bg-surface-2 hover:text-foreground">{planned ? "Show where it looked" : `Show ${steps.length - list.length} more`}</button>}
          {!outline && visuals.map((v) => <div key={v.title} className="relative mb-4 mt-1 bg-surface sm:ml-8"><VisualCard v={v} bare still={!live} /></div>)}
          {outline && <PlanOutline stage={running ? (running.label === "Putting the plan together" ? 1 : 0) : steps.length ? 1 : 0} />}
          {live && !running && !outline && <div className="relative flex gap-3"><span className="grid size-5 shrink-0 place-items-center bg-surface"><LoaderCircle size={18} className="animate-spin text-muted motion-reduce:animate-none" /></span><div aria-hidden className="flex-1 space-y-2 pt-1">{["w-11/12", "w-4/5", "w-3/5"].map((w) => <div key={w} className={cn("ai-shimmer h-3 rounded-full", w)} />)}</div></div>}
          {answer && <div className="relative flex gap-3"><span className="h-fit bg-surface"><Tick bad={bad} /></span><div className="min-w-0 flex-1"><b className="block text-sm font-semibold leading-5">{bad ? "It stopped" : "Answer"}</b><div className="mt-2 space-y-2 leading-relaxed">{answer}</div></div></div>}
        </div>
      </div>
      <footer className="flex min-h-14 flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2">
        {(ms !== undefined || began !== undefined) && <span className="pr-4"><span className="block text-xs text-muted">Time</span><b className="font-mono text-sm font-medium">{ms !== undefined ? <Roll value={secs(ms)} /> : <Clock from={began!} />}</b></span>}
        {steps.length > 0 && <span className="border-l border-border pl-4"><span className="block text-xs text-muted">Looked up</span><b className="font-mono text-sm font-medium"><Roll value={String(steps.length)} /></b></span>}
        <span className="flex-1" />
        {!live && href && <Link href={href} className="flex min-h-11 items-center gap-1.5 rounded-full px-3 text-sm font-medium hover:bg-surface">Open page <ArrowRight size={16} /></Link>}
        {action}
      </footer>
    </section>
  );
}
