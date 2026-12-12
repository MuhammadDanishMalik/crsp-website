"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { TrendingUp, ShoppingBag, Receipt, DollarSign, AlertCircle, ArrowUpRight, ArrowDownRight, ChevronRight, Eye, EyeOff, CalendarRange } from "lucide-react";
import { AreaChart, Area, ResponsiveContainer, XAxis, YAxis, Tooltip, CartesianGrid } from "recharts";
import { formatPKR } from "@/lib/domain/money";
import type { DashboardData } from "@/lib/queries/dashboard";

type Props = {
  name: string;
  data: DashboardData | null;
  /** false: this person must not see money; every rupee figure is already removed on the server */
  money: boolean;
  from: string;
  to: string;
  today: string;
  firstDay: string;
  branch: string;
  branches: { id: string; name: string }[];
};

const addDays = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const nice = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const HIDE_KEY = "crsp.admin.hideMoney";

export function Dashboard({ name, data, money, from, to, today, firstDay }: Props) {
  const router = useRouter();
  // "Hide amounts": the money login can blank every rupee figure (someone looking over the shoulder). Remembered on this device.
  const [hidden, setHidden] = useState(false);
  useEffect(() => { try { setHidden(localStorage.getItem(HIDE_KEY) === "1"); } catch { /* private mode */ } }, []);
  const toggleHidden = () => setHidden((h) => { try { localStorage.setItem(HIDE_KEY, h ? "0" : "1"); } catch { /* private mode */ } return !h; });
  const rs = (v: number) => (hidden ? "Rs ••••" : formatPKR(v));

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

  if (!data) {
    return (
      <div className="flex h-96 flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-surface p-8 text-center">
        <AlertCircle size={40} className="mb-3 text-muted" />
        <h3 className="text-lg font-bold">Dashboard Restricted</h3>
        <p className="max-w-md text-sm text-muted">Your current account role does not have permission to view high-level business analytics.</p>
      </div>
    );
  }

  const oneDay = from === to;
  const periodName = oneDay ? (from === today ? "today" : nice(from)) : `${nice(from)} – ${nice(to)}`;
  const prevName = oneDay ? "the day before" : `the ${data.days} days before`;
  const change = (now: number, before: number) => (before > 0 ? Math.round(((now - before) / before) * 100) : null);
  const salesChange = change(data.sales, data.prevSales), ordersChange = change(data.orders, data.prevOrders);
  const chart: { label: string; sales: number; orders: number }[] = oneDay ? data.hours : data.daily;
  const metric = money ? "sales" : "orders";

  const Delta = ({ pct }: { pct: number | null }) =>
    pct === null ? null : pct >= 0
      ? <span className="flex items-center font-bold text-success"><ArrowUpRight size={14} /> +{pct}%</span>
      : <span className="flex items-center font-bold text-danger"><ArrowDownRight size={14} /> {pct}%</span>;

  return (
    <div className="space-y-6 pb-12">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Overview Dashboard</h1>
          <p className="text-sm text-muted">Welcome back, <span className="font-semibold text-foreground">{name}</span> · {periodName}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {money && (
            <button onClick={toggleHidden} aria-pressed={hidden} title={hidden ? "Show amounts" : "Hide amounts"}
              className={`flex h-10 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold ${hidden ? "border-brand bg-brand/15 text-brand" : "border-border bg-surface text-foreground hover:bg-surface-2"}`}>
              {hidden ? <EyeOff size={14} /> : <Eye size={14} />}{hidden ? "Amounts hidden" : "Hide amounts"}
            </button>
          )}
          <Link href="/admin/orders" className="flex h-10 items-center gap-1.5 rounded-xl bg-brand px-4 text-xs font-bold text-brand-fg shadow-sm hover:opacity-95"><Receipt size={14} /> Orders Record</Link>
          <Link href="/order" className="flex h-10 items-center gap-1.5 rounded-xl border border-border bg-surface px-3 text-xs font-semibold text-foreground hover:bg-surface-2"><ShoppingBag size={14} /> Open POS</Link>
        </div>
      </div>

      {/* Date range: quick choices or any From / To, back to the very first order */}
      <div className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-wrap gap-1.5">
          {presets.map(([label, f, t]) => {
            const on = f === from && t === to;
            return (
              <button key={label} onClick={() => go(f, t)} aria-pressed={on}
                className={`h-9 rounded-lg px-3 text-xs font-bold ${on ? "bg-brand text-brand-fg" : "bg-surface-2 text-foreground hover:bg-border"}`}>{label}</button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
          <CalendarRange size={16} className="text-muted" />
          <label className="flex items-center gap-1.5">From
            <input type="date" value={from} min={firstDay} max={today} onChange={(e) => e.target.value && go(e.target.value, to < e.target.value ? e.target.value : to)}
              className="h-9 rounded-lg border border-border bg-background px-2 text-xs font-semibold text-foreground" />
          </label>
          <label className="flex items-center gap-1.5">To
            <input type="date" value={to} min={firstDay} max={today} onChange={(e) => e.target.value && go(from > e.target.value ? e.target.value : from, e.target.value)}
              className="h-9 rounded-lg border border-border bg-background px-2 text-xs font-semibold text-foreground" />
          </label>
        </div>
      </div>

      {/* KPI cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {money && (
          <Card title="Total Sales" icon={<DollarSign size={18} />} tone="bg-brand/10 text-brand" value={rs(data.sales)}
            foot={<><Delta pct={hidden ? null : salesChange} /><span>vs {prevName}{hidden ? "" : ` (${formatPKR(data.prevSales)})`}</span></>} />
        )}
        <Card title="Total Orders" icon={<Receipt size={18} />} tone="bg-emerald-500/10 text-emerald-500" value={String(data.orders)}
          foot={money ? <span>Average bill: <b className="text-foreground">{rs(data.aov)}</b></span> : <><Delta pct={ordersChange} /><span>vs {prevName} ({data.prevOrders})</span></>} />
        {money ? (
          <Card title="Tax Billed" icon={<TrendingUp size={18} />} tone="bg-indigo-500/10 text-indigo-500" value={rs(data.tax)} foot={<span>FBR / PRA compliance tracked</span>} />
        ) : (
          <Card title="Orders per day" icon={<TrendingUp size={18} />} tone="bg-indigo-500/10 text-indigo-500" value={(data.orders / data.days).toFixed(data.days > 1 ? 1 : 0)}
            foot={<span>{data.days} day{data.days > 1 ? "s" : ""} in this range</span>} />
        )}
        <Card title="Action Alerts" icon={<AlertCircle size={18} />} tone="bg-amber-500/10 text-amber-500" value={String(data.alerts.pendingPayments + data.alerts.lowStock + data.alerts.held)}
          foot={<span>{data.alerts.pendingPayments} unverified pays · {data.alerts.held} held · {data.alerts.lowStock} low stock</span>} />
      </div>

      {/* Sales (or orders) through the day, or day by day for a range */}
      <div className="rounded-2xl border border-border bg-surface p-5 shadow-sm">
        <div className="mb-4">
          <h3 className="font-bold">{oneDay ? "Hour by hour" : "Day by day"} · {money ? "sales" : "orders"}</h3>
          <p className="text-xs text-muted">{periodName}</p>
        </div>
        <div className="h-64 w-full">
          {chart.length === 0 ? <p className="py-24 text-center text-xs text-muted">No orders in this range.</p> : (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chart} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="salesGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#f5b301" stopOpacity={0.4} />
                    <stop offset="95%" stopColor="#f5b301" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" opacity={0.5} />
                <XAxis dataKey="label" stroke="var(--muted)" fontSize={11} tickLine={false} minTickGap={12} />
                <YAxis width={64} stroke="var(--muted)" fontSize={11} tickLine={false} allowDecimals={false}
                  tickFormatter={(v) => (metric === "sales" ? (hidden ? "•••" : `Rs ${Math.round(v / 100).toLocaleString("en-PK")}`) : String(v))} />
                <Tooltip contentStyle={{ backgroundColor: "var(--surface)", borderColor: "var(--border)", borderRadius: "0.75rem", fontSize: "12px" }}
                  formatter={(val) => (metric === "sales" ? [rs(Number(val ?? 0)), "Sales"] : [String(val), "Orders"])} />
                <Area type="monotone" dataKey={metric} stroke="#f5b301" strokeWidth={2.5} fillOpacity={1} fill="url(#salesGrad)" isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="rounded-2xl border border-border bg-surface p-5 shadow-sm lg:col-span-2">
          <div className="mb-4 flex items-center justify-between">
            <div><h3 className="font-bold">Top Selling Items</h3><p className="text-xs text-muted">Most ordered · {periodName}</p></div>
            <Link href="/admin/menu" className="flex items-center gap-1 text-xs font-semibold text-brand hover:underline">Manage menu <ChevronRight size={12} /></Link>
          </div>
          <div className="space-y-3">
            {data.top.length === 0 ? <p className="py-8 text-center text-xs text-muted">No items sold in this range.</p> : data.top.map((item, idx) => (
              <div key={item.name} className="flex items-center justify-between rounded-xl bg-surface-2/50 p-2.5">
                <div className="flex items-center gap-3">
                  <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-surface font-mono text-xs font-black text-muted">#{idx + 1}</span>
                  <span className="text-sm font-semibold">{item.name}</span>
                </div>
                <div className="flex items-center gap-4 text-xs">
                  <span className="rounded bg-brand/10 px-2 py-0.5 font-bold text-brand">{item.qty} sold</span>
                  {money && <span className="font-black tabular-nums">{rs(item.revenue)}</span>}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="space-y-6">
          <div className="rounded-2xl border border-border bg-surface p-5 shadow-sm">
            <h3 className="mb-3 font-bold">Order Types</h3>
            <div className="space-y-2.5">
              {data.types.map((t) => (
                <div key={t.name} className="flex items-center justify-between text-xs">
                  <span className="font-medium capitalize text-muted">{t.name}</span>
                  <div className="flex items-center gap-2">
                    <span className="font-bold">{t.orders} orders</span>
                    {money && <span className="font-mono font-semibold tabular-nums text-foreground">({rs(t.value)})</span>}
                  </div>
                </div>
              ))}
            </div>
          </div>
          {money && (
            <div className="rounded-2xl border border-border bg-surface p-5 shadow-sm">
              <h3 className="mb-3 font-bold">Payment Methods</h3>
              <div className="space-y-2.5">
                {data.methods.map((m) => (
                  <div key={m.name} className="flex items-center justify-between text-xs">
                    <span className="font-medium capitalize text-muted">{m.name}</span>
                    <span className="font-black tabular-nums">{rs(m.value)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Card({ title, icon, tone, value, foot }: { title: string; icon: React.ReactNode; tone: string; value: string; foot: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-border bg-surface p-5 shadow-sm">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wider text-muted">{title}</span>
        <div className={`rounded-xl p-2 ${tone}`}>{icon}</div>
      </div>
      <div className="mt-2 text-2xl font-black tabular-nums">{value}</div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted">{foot}</div>
    </div>
  );
}
