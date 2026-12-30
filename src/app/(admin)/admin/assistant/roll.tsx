"use client";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

const TEN = "0123456789".split("");

/** A figure whose digits roll to their place like the wheels of an iPhone picker, and roll on when it changes. Screen readers and copy get the plain figure. */
export function Roll({ value, className }: { value: string; className?: string }) {
  const [on, setOn] = useState(false);
  useEffect(() => { const a = requestAnimationFrame(() => setOn(true)); return () => cancelAnimationFrame(a); }, []);
  const chars = [...value];
  if (!/\d/.test(value)) return <span className={className}>{value}</span>;
  return (
    <span className={cn("relative inline-block whitespace-nowrap", className)}>
      <span className="sr-only">{value}</span>
      <span aria-hidden className="ai-roll">
        {chars.map((c, i) => {
          const place = chars.length - i; // counted from the right, so Rs 9,999 to Rs 10,000 keeps its wheels
          return /\d/.test(c)
            ? <span key={`d${place}`} className="ai-wheel"><span className="ai-wheel-strip" style={{ transform: `translateY(${on ? -Number(c) * 10 : 0}%)`, transitionDelay: `${Math.min(i, 9) * 35}ms` }}>{TEN.map((n) => <span key={n}>{n}</span>)}</span></span>
            : <span key={`c${place}`}>{c === " " ? "\u00A0" : c}</span>;
        })}
      </span>
    </span>
  );
}
