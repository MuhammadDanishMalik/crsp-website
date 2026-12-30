"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/** The look of every card on this page: a raised sheet, with a quieter strip below it for the status and the next step. */
export function Frame({ children, footer, className, ...rest }: { children: ReactNode; footer?: ReactNode; className?: string } & React.ComponentProps<"section">) {
  return (
    <section {...rest} className={cn("w-full ai-frame rounded-3xl p-1 shadow-sm", className)}>
      <div className="rounded-[1.25rem] border border-border bg-surface p-4 shadow-sm">{children}</div>
      {footer && <div className="flex min-h-11 flex-wrap items-center gap-2 px-4 py-1.5 text-sm">{footer}</div>}
    </section>
  );
}

/** Opens and closes smoothly; closed parts cannot be reached with the keyboard. */
export const Fold = ({ open, children }: { open: boolean; children: ReactNode }) => <div className="ai-fold" data-open={open}><div>{children}</div></div>;

/** A ring with one segment per step; finished ones are filled in. */
export function Ring({ done, total }: { done: number; total: number }) {
  const n = Math.max(1, total), gap = n > 1 ? 14 : 0, len = 360 / n - gap;
  const at = (deg: number) => { const r = ((deg - 90) * Math.PI) / 180; return `${(20 + 17 * Math.cos(r)).toFixed(2)} ${(20 + 17 * Math.sin(r)).toFixed(2)}`; };
  return (
    <span className="relative grid size-11 shrink-0 place-items-center" aria-hidden>
      <svg viewBox="0 0 40 40" className="absolute inset-0">
        {n === 1 ? <circle cx="20" cy="20" r="17" fill="none" strokeWidth="3" className={done ? "stroke-foreground" : "stroke-border"} />
          : Array.from({ length: n }, (_, i) => { const a = i * (360 / n) + gap / 2; return <path key={i} d={`M ${at(a)} A 17 17 0 ${len > 180 ? 1 : 0} 1 ${at(a + len)}`} fill="none" strokeWidth="3" strokeLinecap="round" className={i < done ? "stroke-foreground" : "stroke-border"} />; })}
      </svg>
      <b className="text-sm">{total || "·"}</b>
    </span>
  );
}

const N = 7;
/** A small board of lights with a trail wandering over it. One canvas at 11 pictures a second: next to no work for the old shop PC. */
export function Lights() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const x = ref.current?.getContext("2d");
    if (!x) return;
    const trail: [number, number][] = [[0, 5], [1, 5], [2, 4], [3, 3]], cell = 84 / N;
    let dir: [number, number] = [1, 0];
    const draw = () => {
      x.clearRect(0, 0, 84, 84);
      for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
        const k = trail.findIndex(([a, b]) => a === c && b === r);
        x.fillStyle = k < 0 ? "rgba(245,140,20,.24)" : ["#ffe27a", "#fbbf24", "#f59e0b", "#d97706", "#a85a08", "#7c4207"][k] ?? "#5a3006";
        x.beginPath(); x.roundRect(c * cell + 1.5, r * cell + 1.5, cell - 3, cell - 3, 2.5); x.fill();
      }
    };
    draw();
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => {
      const [c, r] = trail[0], free = ([a, b]: [number, number]) => c + a >= 0 && c + a < N && r + b >= 0 && r + b < N && !trail.some(([p, q]) => p === c + a && q === r + b);
      const ways = ([[1, 0], [-1, 0], [0, 1], [0, -1]] as [number, number][]).filter(free);
      if (!free(dir) || Math.random() < 0.35) dir = ways[Math.floor(Math.random() * ways.length)] ?? dir;
      if (free(dir)) trail.unshift([c + dir[0], r + dir[1]]);
      if (trail.length > 6 || !free(dir)) trail.pop();
      if (!trail.length) trail.push([3, 3]);
      draw();
    }, 90);
    return () => clearInterval(t);
  }, []);
  return <canvas ref={ref} width={84} height={84} aria-hidden className="size-6" />;
}
/** Always black, in the light theme too, so the lights can glow. */
export const ThinkingPill = ({ label }: { label: string }) => (
  <div className="inline-flex max-w-full items-center gap-3 rounded-full bg-black py-2.5 pl-4 pr-5 shadow-lg ring-1 ring-white/10"><Lights /><span className="ai-shimmer-dark truncate font-semibold">{label}</span></div>
);
