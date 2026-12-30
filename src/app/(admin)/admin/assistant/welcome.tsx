"use client";
import { ArrowRight } from "lucide-react";
import type { Starter } from "@/lib/ai/starters";
import { cn } from "@/lib/utils";

const PLAIN = ["Kaunsa stock khatam hone wala hai?", "Record check karo, kuch ghalat to nahi?", "Is mahine kis din kitne orders aaye?"];
const TILT = ["sm:-rotate-3", "sm:rotate-2", "sm:-rotate-2", "sm:rotate-3"];

/** The empty screen: what is going on in the shop, each card one tap away from the question behind it. */
export function Welcome({ starters, onAsk, disabled }: { starters: Starter[]; onAsk: (q: string) => void; disabled: boolean }) {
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
                <span className="mt-0.5 line-clamp-2 px-1 font-bold leading-snug">{s.value}</span>
                <span className="mt-0.5 px-1 text-xs text-muted">{s.note}</span>
                <span className="mt-auto flex items-end gap-1 px-1 pb-1 pt-3 text-xs font-medium"><span className="flex-1">{s.question}</span><ArrowRight size={16} className="shrink-0 text-muted transition-transform group-hover:translate-x-0.5" /></span>
              </button>
            );
          })}
        </div>
      )}
      <div className="mt-8 flex flex-wrap justify-center gap-2">{PLAIN.map((q) => <button key={q} type="button" disabled={disabled} onClick={() => onAsk(q)} className="min-h-11 rounded-full border border-border bg-surface px-4 text-sm hover:bg-surface-2">{q}</button>)}</div>
    </div>
  );
}
