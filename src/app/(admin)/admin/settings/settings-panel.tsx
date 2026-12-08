"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { createTerminal, saveTaxRule, setPaymentMethodEnabled, setPaymentMethodProvider } from "@/lib/actions/settings";
import { saveBusiness, saveReceiptText, setDeliveryArea, setSocialLinks, setWebsiteOrdering } from "@/lib/actions/settings";
import { saveLoyaltyRules } from "@/lib/actions/customers-admin";
import { removeScheduledReport, saveScheduledReport, sendSummaryNow } from "@/lib/actions/notify";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Tax = { id: string; name: string; ratePercent: number; orderTypes: string[]; paymentMethods: string[]; isInclusive: boolean; isActive: boolean };
const LABEL: Record<string, string> = { cash: "Cash", card: "Card", jazzcash: "JazzCash", easypaisa: "Easypaisa", raast: "Raast QR", bank_transfer: "Bank transfer" };

type Loyalty = { earnPer100: number; pointValueRupees: number; minRedeem: number; active: boolean };
type Rep = { id: string; channel: string; recipient: string; sendAt: string; lastSentOn: string };

type Biz = { name: string; ntn: string; strn: string; serviceChargePercent: number; lockMinutes: number };
type Rcpt = { header: string; footer: string; footerUr: string };

export function SettingsPanel({ can, methods, taxes, terminals, loyalty, reports, business, receipt, website, delivery, social }: { social: Record<string, string> | null; delivery: { lat: number; lng: number; extraPerKm: number; confirmed: boolean } | null; can: { payments: boolean; tax: boolean; terminals: boolean; loyalty: boolean; business: boolean }; methods: { method: string; enabled: boolean; provider: string; options: { id: string; label: string }[] }[]; taxes: Tax[]; terminals: { id: string; name: string; lastSeen: string | null }[]; loyalty: Loyalty; reports: Rep[]; business: Biz | null; receipt: Rcpt | null; website: { open: boolean; message: string; hours: string } | null }) {
  const router = useRouter();
  const [, start] = useTransition();
  const [msg, setMsg] = useState("");
  const [termName, setTermName] = useState("");
  const run = (fn: () => Promise<{ ok: boolean; error?: string; message?: string }>, ok = "") => start(async () => { const r = await fn(); setMsg(r.ok ? (r.message ?? ok) : (r.error ?? "")); router.refresh(); });
  return (
    <div className="max-w-3xl space-y-8">
      <h1 className="text-3xl font-bold">Settings</h1>
      {msg && <p className="rounded-xl bg-accent/20 p-3">{msg}</p>}
      {website && <WebsiteSection value={website} onSave={(v) => run(() => setWebsiteOrdering(v))} />}
      {social && <SocialSection value={social} onSave={(v) => run(() => setSocialLinks(v))} />}
      {delivery && <DeliverySection value={delivery} onSave={(v) => run(() => setDeliveryArea(v))} />}
      {business && <BusinessSection value={business} onSave={(v) => run(() => saveBusiness(v), "Business details saved")} />}
      {receipt && <ReceiptSection value={receipt} onSave={(v) => run(() => saveReceiptText(v), "Receipt text saved")} />}

      <section>
        <h2 className="mb-2 text-lg font-semibold">Payment methods</h2>
        <div className="grid grid-cols-2 gap-2">
          {methods.map((m) => (
            <div key={m.method} className="rounded-xl border border-border bg-surface p-3">
              <label className="flex h-9 items-center justify-between"><span className="font-medium">{LABEL[m.method] ?? m.method}</span>
                <input type="checkbox" className="h-6 w-6" checked={m.enabled} disabled={!can.payments} onChange={(e) => run(() => setPaymentMethodEnabled(m.method, e.target.checked))} /></label>
              {m.options.length > 1 && (
                <select aria-label={`${LABEL[m.method] ?? m.method} provider`} className="mt-1 min-h-11 w-full rounded-lg border border-border bg-surface-2 px-2 text-sm" disabled={!can.payments} value={m.provider} onChange={(e) => run(() => setPaymentMethodProvider(m.method, e.target.value), "Provider updated")}>
                  {m.options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                </select>
              )}
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 className="mb-1 text-lg font-semibold">Tax rules</h2>
        <p className="mb-2 text-sm text-muted">Leave order types / payment methods empty to apply to all. Rates here are placeholders — enter current FBR / PRA rates.</p>
        {taxes.map((t) => <TaxRow key={t.id} tax={t} disabled={!can.tax} onSave={(v) => run(() => saveTaxRule(v))} />)}
      </section>

      <section>
        <h2 className="mb-2 text-lg font-semibold">Terminals</h2>
        {terminals.map((t) => <div key={t.id} className="mb-1 flex justify-between rounded-xl bg-surface p-3"><span className="font-medium">{t.name}</span><span className="text-sm text-muted">{t.lastSeen ? `last seen ${new Date(t.lastSeen).toLocaleString()}` : "never connected"}</span></div>)}
        {can.terminals && (
          <div className="mt-2 flex gap-2"><Input placeholder="New terminal name" value={termName} onChange={(e) => setTermName(e.target.value)} /><Button onClick={() => run(async () => { const r = await createTerminal(termName); setTermName(""); return r; })}>Register</Button></div>
        )}
      </section>

      {can.loyalty && <LoyaltySection value={loyalty} onSave={(v) => run(() => saveLoyaltyRules(v), "Loyalty rules saved")} />}
      {can.business && <ReportsSection reports={reports} run={run} />}
    </div>
  );
}

function LoyaltySection({ value, onSave }: { value: Loyalty; onSave: (v: Loyalty) => void }) {
  const [v, setV] = useState({ earn: String(value.earnPer100), val: String(value.pointValueRupees), min: String(value.minRedeem), active: value.active });
  return (
    <section>
      <h2 className="mb-2 text-lg font-semibold">Loyalty points</h2>
      <div className="flex flex-wrap items-center gap-3 rounded-xl bg-surface p-3">
        <label className="flex items-center gap-2 text-sm">Earn <Input className="w-20" inputMode="decimal" value={v.earn} onChange={(e) => setV({ ...v, earn: e.target.value })} /> points per Rs 100</label>
        <label className="flex items-center gap-2 text-sm">1 point = Rs <Input className="w-20" inputMode="decimal" value={v.val} onChange={(e) => setV({ ...v, val: e.target.value })} /></label>
        <label className="flex items-center gap-2 text-sm">Redeem from <Input className="w-24" inputMode="numeric" value={v.min} onChange={(e) => setV({ ...v, min: e.target.value })} /> points</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-5 w-5" checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} />Active</label>
        <Button onClick={() => onSave({ earnPer100: Number(v.earn), pointValueRupees: Number(v.val), minRedeem: Number(v.min), active: v.active })}>Save</Button>
      </div>
    </section>
  );
}

function ReportsSection({ reports, run }: { reports: Rep[]; run: (fn: () => Promise<{ ok: boolean; error?: string; message?: string }>, ok?: string) => void }) {
  const [v, setV] = useState({ channel: "email", recipient: "", sendAt: "23:30" });
  return (
    <section>
      <h2 className="mb-1 text-lg font-semibold">Daily summary to the owner</h2>
      <p className="mb-2 text-sm text-muted">Sent once a day after the chosen time. Needs a scheduler calling <code>/api/cron/daily-summary</code> every few minutes (see README). Without email/WhatsApp credentials messages are only logged.</p>
      {reports.map((r) => (
        <div key={r.id} className="mb-2 flex items-center gap-3 rounded-xl bg-surface p-3">
          <span className="rounded bg-surface-2 px-2 py-0.5 text-xs font-bold uppercase">{r.channel}</span><span className="flex-1 font-medium">{r.recipient}</span><span className="text-sm text-muted">at {r.sendAt}{r.lastSentOn && ` · last ${r.lastSentOn}`}</span>
          <Button variant="secondary" className="min-h-10" onClick={() => run(() => sendSummaryNow(r.id))}>Send now</Button>
          <Button variant="ghost" className="min-h-10 text-danger" onClick={() => run(() => removeScheduledReport(r.id))}>Remove</Button>
        </div>
      ))}
      <div className="flex gap-2">
        <select className="min-h-12 rounded-xl border border-border bg-surface-2 px-3" value={v.channel} onChange={(e) => setV({ ...v, channel: e.target.value })}><option value="email">Email</option><option value="whatsapp">WhatsApp</option></select>
        <Input placeholder={v.channel === "email" ? "owner@example.com" : "923001234567"} value={v.recipient} onChange={(e) => setV({ ...v, recipient: e.target.value })} />
        <Input type="time" className="w-32" value={v.sendAt} onChange={(e) => setV({ ...v, sendAt: e.target.value })} />
        <Button onClick={() => { run(() => saveScheduledReport(v), "Added"); setV({ ...v, recipient: "" }); }}>Add</Button>
      </div>
    </section>
  );
}

function TaxRow({ tax, disabled, onSave }: { tax: Tax; disabled: boolean; onSave: (v: Tax) => void }) {
  const [rate, setRate] = useState(String(tax.ratePercent));
  const [active, setActive] = useState(tax.isActive);
  const [inclusive, setInclusive] = useState(tax.isInclusive);
  return (
    <div className="mb-2 flex items-center gap-3 rounded-xl bg-surface p-3">
      <span className="flex-1 font-medium">{tax.name}</span>
      <Input className="w-24" inputMode="decimal" value={rate} disabled={disabled} onChange={(e) => setRate(e.target.value)} /><span>%</span>
      <label className="flex items-center gap-1 text-sm"><input type="checkbox" className="h-5 w-5" checked={inclusive} disabled={disabled} onChange={(e) => setInclusive(e.target.checked)} />Inclusive</label>
      <label className="flex items-center gap-1 text-sm"><input type="checkbox" className="h-5 w-5" checked={active} disabled={disabled} onChange={(e) => setActive(e.target.checked)} />Active</label>
      <Button disabled={disabled} onClick={() => onSave({ ...tax, ratePercent: Number(rate), isActive: active, isInclusive: inclusive })}>Save</Button>
    </div>
  );
}

function BusinessSection({ value, onSave }: { value: Biz; onSave: (v: unknown) => void }) {
  const [v, setV] = useState({ name: value.name, ntn: value.ntn, strn: value.strn, sc: String(value.serviceChargePercent), lock: String(value.lockMinutes) });
  return (
    <section>
      <h2 className="mb-2 text-lg font-semibold">Business</h2>
      <div className="grid grid-cols-2 gap-3 rounded-xl bg-surface p-3">
        <label className="text-sm text-muted">Business name<Input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></label>
        <label className="text-sm text-muted">NTN<Input value={v.ntn} onChange={(e) => setV({ ...v, ntn: e.target.value })} /></label>
        <label className="text-sm text-muted">Sales tax reg. no. (STRN)<Input value={v.strn} onChange={(e) => setV({ ...v, strn: e.target.value })} /></label>
        <label className="text-sm text-muted">Dine-in service charge %<Input inputMode="decimal" value={v.sc} onChange={(e) => setV({ ...v, sc: e.target.value })} /></label>
        <label className="text-sm text-muted">Lock the till screen after (minutes)<Input inputMode="numeric" value={v.lock} onChange={(e) => setV({ ...v, lock: e.target.value })} /></label>
        <div className="flex items-end"><Button onClick={() => onSave({ name: v.name, ntn: v.ntn || undefined, strn: v.strn || undefined, serviceChargePercent: Number(v.sc) || 0, lockMinutes: Number(v.lock) || 5 })}>Save</Button></div>
      </div>
    </section>
  );
}

function ReceiptSection({ value, onSave }: { value: Rcpt; onSave: (v: unknown) => void }) {
  const [v, setV] = useState(value);
  return (
    <section>
      <h2 className="mb-1 text-lg font-semibold">Receipt text</h2>
      <p className="mb-2 text-sm text-muted">Printed on every receipt. The Urdu line shows on the on-screen/browser receipt; thermal printers print English only.</p>
      <div className="space-y-2 rounded-xl bg-surface p-3">
        <label className="block text-sm text-muted">Line under the address (optional)<Input value={v.header} onChange={(e) => setV({ ...v, header: e.target.value })} /></label>
        <label className="block text-sm text-muted">Thank-you message (English)<Input value={v.footer} onChange={(e) => setV({ ...v, footer: e.target.value })} /></label>
        <label className="block text-sm text-muted">Thank-you message (Urdu)<Input dir="rtl" value={v.footerUr} onChange={(e) => setV({ ...v, footerUr: e.target.value })} /></label>
        <Button onClick={() => onSave(v)}>Save</Button>
      </div>
    </section>
  );
}

function WebsiteSection({ value, onSave }: { value: { open: boolean; message: string; hours: string }; onSave: (v: { open: boolean; message: string; hours: string }) => void }) {
  const [message, setMessage] = useState(value.message);
  const [hours, setHours] = useState(value.hours);
  return (
    <section className={`rounded-2xl border-2 p-4 ${value.open ? "border-success/50" : "border-danger/50"}`}>
      <h2 className="text-lg font-semibold">Website orders</h2>
      <p className="mt-1 text-sm">{value.open ? "The website is taking orders." : "The website is NOT taking orders. Visitors can read the menu only."}</p>
      <label className="mt-3 block text-sm font-medium">Order timing shown on the website</label>
      <div className="flex gap-2"><Input value={hours} maxLength={80} onChange={(e) => setHours(e.target.value)} /><Button variant="secondary" onClick={() => onSave({ open: value.open, message, hours })}>Save timing</Button></div>
      <label className="mt-3 block text-sm font-medium">Message shown to visitors while orders are off</label>
      <Input value={message} maxLength={240} placeholder="We are not taking website orders right now. Takeaway only." onChange={(e) => setMessage(e.target.value)} />
      <div className="mt-3 flex gap-2">
        <Button variant={value.open ? "danger" : "success"} onClick={() => onSave({ open: !value.open, message, hours })}>{value.open ? "Stop taking website orders" : "Start taking website orders"}</Button>
        {!value.open && <Button variant="secondary" onClick={() => onSave({ open: false, message, hours })}>Save message</Button>}
      </div>
    </section>
  );
}

function DeliverySection({ value, onSave }: { value: { lat: number; lng: number; extraPerKm: number; confirmed: boolean }; onSave: (v: { lat: number; lng: number; extraPerKmRupees: number }) => void }) {
  const [lat, setLat] = useState(String(value.lat)), [lng, setLng] = useState(String(value.lng)), [perKm, setPerKm] = useState(String(value.extraPerKm / 100));
  const [msg, setMsg] = useState("");
  const here = () => navigator.geolocation?.getCurrentPosition((p) => { setLat(p.coords.latitude.toFixed(6)); setLng(p.coords.longitude.toFixed(6)); setMsg("Location taken from this device. Press Save."); }, () => setMsg("Could not read this device's location (allow location for this site)."), { enableHighAccuracy: true, timeout: 20000 });
  return (
    <section className={`rounded-2xl border-2 p-4 ${value.confirmed ? "border-border" : "border-warn/60"}`}>
      <h2 className="text-lg font-semibold">Website delivery area</h2>
      <p className="mt-1 text-sm text-muted">Up to 5 km from the shop: no distance charge (Rs 100 under Rs 1000, free from Rs 1000). 5 to 10 km: extra charge for every started km beyond 5. Over 10 km: not delivered.</p>
      {!value.confirmed && <p className="mt-2 rounded-xl bg-warn/15 p-2 text-sm font-semibold text-warn">The shop location is not set yet (the centre of Mianwali is used). Stand in the shop and press “Use this device’s location”, then Save.</p>}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <div><label className="text-sm font-medium">Shop latitude</label><Input inputMode="decimal" value={lat} onChange={(e) => setLat(e.target.value)} /></div>
        <div><label className="text-sm font-medium">Shop longitude</label><Input inputMode="decimal" value={lng} onChange={(e) => setLng(e.target.value)} /></div>
      </div>
      <label className="mt-3 block text-sm font-medium">Extra charge per km beyond 5 km (Rs)</label>
      <Input className="w-40" inputMode="decimal" value={perKm} onChange={(e) => setPerKm(e.target.value)} />
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="secondary" onClick={here}>Use this device’s location</Button>
        <Button onClick={() => onSave({ lat: Number(lat), lng: Number(lng), extraPerKmRupees: Number(perKm) })}>Save</Button>
      </div>
      {msg && <p className="mt-2 text-sm text-muted">{msg}</p>}
    </section>
  );
}

function SocialSection({ value, onSave }: { value: Record<string, string>; onSave: (v: Record<string, string>) => void }) {
  const [v, setV] = useState(value);
  return (
    <section className="rounded-2xl border-2 border-border p-4">
      <h2 className="text-lg font-semibold">Social media on the website</h2>
      <p className="mt-1 text-sm text-muted">Paste the link of each page. Empty ones are not shown. WhatsApp is always shown with the shop number.</p>
      {([["instagram", "Instagram"], ["facebook", "Facebook"], ["tiktok", "TikTok"], ["youtube", "YouTube"]] as const).map(([k, name]) => (
        <div key={k} className="mt-3"><label className="text-sm font-medium">{name}</label><Input value={v[k] ?? ""} maxLength={300} placeholder={`https://${k}.com/…`} onChange={(e) => setV({ ...v, [k]: e.target.value })} /></div>
      ))}
      <Button className="mt-3" onClick={() => onSave(v)}>Save links</Button>
    </section>
  );
}
