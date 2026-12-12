"use client";

import { useRouter } from "next/navigation";
import { CalendarRange } from "lucide-react";

const addDays = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

/** Quick ranges (Today … Since day one) and any From / To, kept in the address (?from=&to=) so the page loads that range. */
export function DateRangeBar({ from, to, today, firstDay, latest }: { from: string | null; to: string | null; today: string; firstDay: string; /** a first button that clears the range ("Latest orders") */ latest?: string }) {
  const router = useRouter();
  const go = (f: string, t: string) => {
    const url = new URL(window.location.href);
    url.searchParams.delete("date");
    url.searchParams.set("from", f);
    url.searchParams.set("to", t);
    router.push(url.toString());
  };
  const monthStart = `${today.slice(0, 7)}-01`;
  const lastMonthEnd = addDays(monthStart, -1);
  const presets: [string, string, string][] = [
    ["Today", today, today],
    ["Yesterday", addDays(today, -1), addDays(today, -1)],
    ["Last 7 days", addDays(today, -6), today],
    ["This month", monthStart, today],
    ["Last month", `${lastMonthEnd.slice(0, 7)}-01`, lastMonthEnd],
    ["Since day one", firstDay, today],
  ];
  const f = from ?? today, t = to ?? today;
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-3 xl:flex-row xl:items-center xl:justify-between">
      <div className="flex flex-wrap gap-1.5">
        {latest && (
          <button onClick={() => { const url = new URL(window.location.href); url.searchParams.delete("from"); url.searchParams.delete("to"); router.push(url.toString()); }} aria-pressed={!from}
            className={`h-9 rounded-lg px-3 text-xs font-bold ${!from ? "bg-brand text-brand-fg" : "bg-surface-2 text-foreground hover:bg-border"}`}>{latest}</button>
        )}
        {presets.map(([label, pf, pt]) => {
          const on = from === pf && to === pt;
          return (
            <button key={label} onClick={() => go(pf, pt)} aria-pressed={on}
              className={`h-9 rounded-lg px-3 text-xs font-bold ${on ? "bg-brand text-brand-fg" : "bg-surface-2 text-foreground hover:bg-border"}`}>{label}</button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
        <CalendarRange size={16} className="text-muted" />
        <label className="flex items-center gap-1.5">From
          <input type="date" value={f} min={firstDay} max={today} onChange={(e) => e.target.value && go(e.target.value, t < e.target.value ? e.target.value : t)}
            className="h-9 rounded-lg border border-border bg-background px-2 text-xs font-semibold text-foreground" />
        </label>
        <label className="flex items-center gap-1.5">To
          <input type="date" value={t} min={firstDay} max={today} onChange={(e) => e.target.value && go(f > e.target.value ? e.target.value : f, e.target.value)}
            className="h-9 rounded-lg border border-border bg-background px-2 text-xs font-semibold text-foreground" />
        </label>
      </div>
    </div>
  );
}
