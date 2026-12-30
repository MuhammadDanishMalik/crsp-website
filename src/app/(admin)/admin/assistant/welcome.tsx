"use client";
import { ArrowRight, CloudSun, Download, Eye } from "lucide-react";
import type { Starter } from "@/lib/ai/starters";
import type { Part } from "@/lib/ai/missing";
import type { Finding } from "@/lib/ai/watch";
import { cn } from "@/lib/utils";
import { Roll } from "./roll";

const PLAIN = ["Kaunsa stock khatam hone wala hai?", "Dukaan mein kya cheez normal nahi hai?", "Is mahine kis din kitne orders aaye?"];
const TILT = ["sm:-rotate-3", "sm:rotate-2", "sm:-rotate-2", "sm:rotate-3"];

/** The empty screen: what is going on in the shop, each card one tap away from the question behind it. */
export function Welcome({ starters, findings, missing, weather, onAsk, disabled }: { starters: Starter[]; findings: Finding[]; missing: { percent: number; parts: Part[] } | null; weather: string | null; onAsk: (q: string) => void; disabled: boolean }) {
  return (
    <div className="ai-grid flex min-h-full flex-col items-center justify-center overflow-x-clip rounded-3xl px-3 py-8 text-center">
      <h2 className="text-balance text-3xl font-semibold tracking-tight sm:text-4xl">Ask about your shop.<br />See the answer, not just read it.</h2>
      <p className="mt-3 text-muted">Sales, profit, stock, staff, customers. Or send a photo of a bill.</p>
      {starters.length > 0 && (
        <div className="mt-9 grid w-full max-w-3xl grid-cols-2 gap-3 sm:flex sm:justify-center sm:gap-0">
          {starters.map((s, i) => {
            const max = Math.max(1, ...s.bars);
            return (
              <button key={s.title} type="button" disabled={disabled} onClick={() => onAsk(s.question)}
                className={cn("ai-deal group flex min-w-0 flex-col rounded-3xl border border-border bg-surface p-3 text-left shadow-lg transition-transform duration-200 hover:z-10 hover:rotate-0 hover:-translate-y-2 focus-visible:z-10 focus-visible:rotate-0 motion-reduce:transition-none sm:-mx-1 sm:max-w-48 sm:flex-1", TILT[i])} style={{ animationDelay: `${i * 70}ms` }}>
                <span aria-hidden className="flex h-20 items-end gap-1 rounded-2xl bg-surface-2 p-3">{s.bars.map((b, k) => <span key={k} className="min-w-0 flex-1 rounded-t-sm" style={{ height: `${Math.max(4, (b / max) * 100)}%`, background: b === max ? "var(--series-1)" : "color-mix(in srgb, var(--series-1) 40%, transparent)" }} />)}</span>
                <span className="mt-3 px-1 text-xs text-muted">{s.title}</span>
                <span className="mt-0.5 line-clamp-2 px-1 font-bold leading-snug">{/^Rs /.test(s.value) ? <Roll value={s.value} /> : s.value}</span>
                <span className="mt-0.5 px-1 text-xs text-muted">{s.note}</span>
                <span className="mt-auto flex items-end gap-1 px-1 pb-1 pt-3 text-xs font-medium"><span className="flex-1">{s.question}</span><ArrowRight size={16} className="shrink-0 text-muted transition-transform group-hover:translate-x-0.5" /></span>
              </button>
            );
          })}
        </div>
      )}
      {missing && missing.percent < 100 && (
        <section className="mt-9 w-full max-w-2xl rounded-3xl border border-border bg-surface p-2 text-left">
          <div className="px-3 pb-2 pt-2">
            <div className="flex items-baseline gap-3"><h3 className="flex-1 font-semibold">Your shop&apos;s own data</h3><span className="text-sm tabular-nums text-muted"><Roll value={`${missing.percent}%`} /> is in</span></div>
            <div role="progressbar" aria-label="Data given so far" aria-valuenow={missing.percent} aria-valuemin={0} aria-valuemax={100} className="mt-2 h-2 overflow-hidden rounded-full bg-surface-2"><div className="ai-fill h-full rounded-full bg-success" style={{ width: `${missing.percent}%` }} /></div>
          </div>
          {missing.parts.filter((p) => p.missing.length).map((p) => (
            <div key={p.key} className="flex items-center gap-1">
              <button type="button" disabled={disabled} onClick={() => onAsk(p.question)} className="group flex min-w-0 flex-1 items-center gap-3 rounded-2xl px-3 py-2.5 text-left hover:bg-surface-2 ai-press">
                <span className="min-w-0 flex-1"><span className="flex gap-3 text-sm font-semibold"><span className="flex-1">{p.label}</span><span className="tabular-nums text-muted"><Roll value={`${p.done} of ${p.total}`} /></span></span><span className="mt-0.5 line-clamp-2 text-xs text-muted">{p.why}</span></span>
                <ArrowRight size={16} className="shrink-0 text-muted transition-transform group-hover:translate-x-0.5" />
              </button>
              {p.sheet && <a href={`/api/assistant/sheet?what=${p.sheet}`} download className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl px-3 text-xs font-medium hover:bg-surface-2" title="Fill it in, then attach it here"><Download size={16} /> CSV</a>}
            </div>
          ))}
        </section>
      )}
      {findings.length > 0 && (
        <section className="mt-9 w-full max-w-2xl rounded-3xl border border-border bg-surface p-2 text-left">
          <h3 className="flex items-center gap-2 px-3 pb-1 pt-2 text-sm text-muted"><Eye size={16} /> Not normal for your shop, last 7 days</h3>
          {findings.map((f) => (
            <button key={f.title} type="button" disabled={disabled} onClick={() => onAsk(f.question)} className="group flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left hover:bg-surface-2">
              <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{f.title}</span><span className="mt-0.5 line-clamp-2 text-xs text-muted">{f.detail}</span></span>
              <ArrowRight size={16} className="shrink-0 text-muted transition-transform group-hover:translate-x-0.5" />
            </button>
          ))}
        </section>
      )}
      <div className="mt-8 flex flex-wrap justify-center gap-2">
        {weather && <button type="button" disabled={disabled} onClick={() => onAsk("Aaj ke mausam ke hisab se kaunsi post lagaun?")} className="flex min-h-11 items-center gap-2 rounded-full border border-border bg-surface px-4 text-sm hover:bg-surface-2"><CloudSun size={16} className="text-muted" /><span className="text-muted">{weather}</span> Aaj kya post lagaun?</button>}
        {PLAIN.map((q) => <button key={q} type="button" disabled={disabled} onClick={() => onAsk(q)} className="ai-press min-h-11 rounded-full border border-border bg-surface px-4 text-sm hover:bg-surface-2">{q}</button>)}</div>
    </div>
  );
}
