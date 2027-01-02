"use client";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { BellRing, MapPin, Pencil, Phone, Printer, User } from "lucide-react";
import { EditCustomerDialog } from "@/components/orders/edit-customer-dialog";
import { WhatsAppIcon } from "@/components/brand/whatsapp-icon";
import { decideWebsiteOrder, listWebsiteOrders, markPickupPaid, type WebsiteOrderRow } from "@/lib/actions/website-orders";
import { useBranchEvents } from "@/lib/realtime/use-events";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { formatPKR } from "@/lib/domain/money";
import { cn } from "@/lib/utils";
import { printReceipt } from "./pay-dialog";
import { playTones } from "@/lib/sound";

const beep = () => playTones([880, 1175, 880, 1175]);

const phoneForWa = (p: string) => { const d = p.replace(/\D/g, ""); return d.startsWith("92") ? d : d.startsWith("0") ? `92${d.slice(1)}` : d; };

/** POS "Website" tab: orders from the website wait here until the kitchen accepts them; a sound rings for every new one. */
export function WebsiteTab({ onEdit }: { onEdit: (orderId: string) => void }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<WebsiteOrderRow[]>([]);
  const [newCount, setNewCount] = useState(0);
  const [error, setError] = useState("");
  const [busy, startBusy] = useTransition();
  const [msg, setMsg] = useState("");
  const lastNew = useRef(0);
  const [details, setDetails] = useState<WebsiteOrderRow | null>(null);

  const refresh = useCallback(async () => {
    const r = await listWebsiteOrders();
    if (!r.ok) return setError(r.error);
    setError(""); setRows(r.rows); setNewCount(r.newCount);
    if (r.newCount > lastNew.current) beep();
    lastNew.current = r.newCount;
  }, []);
  useBranchEvents(() => refresh(), 20_000);
  useEffect(() => { void refresh(); }, [refresh]);
  // keep ringing every 20 s while an order is still waiting
  useEffect(() => { if (!newCount) return; const t = setInterval(beep, 20_000); return () => clearInterval(t); }, [newCount]);

  const decide = (id: string, d: "accept" | "reject") => startBusy(async () => {
    const r = await decideWebsiteOrder(id, d);
    setMsg(r.ok ? (d === "accept" ? "Accepted. Printing the kitchen slip and the receipt…" : "Order rejected") : r.error);
    await refresh();
    if (r.ok && d === "accept") setMsg(`Accepted. ${await printReceipt(id)}`); // same two slips as a counter order
  });
  const print = (id: string, receiptOnly: boolean) => startBusy(async () => { setMsg((await printReceipt(id, receiptOnly)) || "Printing…"); });

  return (
    <>
      <button onClick={() => { setOpen(true); beep(); }} className={cn("relative flex h-12 items-center gap-2 rounded-xl px-4 font-semibold transition", newCount ? "animate-pulse bg-danger text-white" : "text-muted hover:text-foreground")}>
        <BellRing size={18} />Website
        {newCount > 0 && <span className="rounded-full bg-white px-2 text-sm font-black text-danger">{newCount}</span>}
      </button>
      {open && (
        <Modal title="Website orders" onClose={() => setOpen(false)} width="max-w-3xl">
          {error && <p className="mb-3 text-danger">{error}</p>}
          {msg && <p className="mb-3 rounded-xl bg-accent/15 p-3 text-sm font-semibold">{msg}</p>}
          {!rows.length && <p className="py-12 text-center text-lg text-muted">No website orders in the last 24 hours</p>}
          <div className="space-y-4">
            {rows.map((o) => (
              <div key={o.orderId} className={cn("rounded-2xl border-2 p-4", o.state === "new" ? "border-danger bg-danger/5" : o.state === "accepted" ? (o.pickup && !o.paid ? "border-warn bg-warn/5" : "border-success/50") : "border-border opacity-60")}>
                <div className="flex items-center justify-between gap-3">
                  <div><span className="text-2xl font-black">#{o.orderNo}</span><span className="ml-2 text-sm text-muted">{new Date(o.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span></div>
                  <span className={cn("rounded-lg px-2.5 py-1 text-xs font-bold uppercase", o.state === "new" ? "bg-danger text-white" : o.state === "accepted" ? "bg-success/20 text-success" : "bg-surface-2 text-muted")}>{o.state === "new" ? "New — waiting" : o.state}</span>
                  {o.pickup && <span className="rounded-lg bg-warn px-2.5 py-1 text-xs font-black uppercase text-white">Pickup</span>}
                  <span className="text-xl font-black tabular-nums">{formatPKR(o.total)}</span>
                </div>
                <ul className="mt-3 space-y-1">
                  {o.items.map((i, k) => (
                    <li key={k}><span className="font-bold">{i.qty}× {i.name}</span>{i.mods.length > 0 && <span className="text-sm text-muted"> — {i.mods.join(", ")}</span>}{i.note && <span className="block pl-4 text-sm font-semibold text-accent">“{i.note}”</span>}</li>
                  ))}
                </ul>
                <div className="mt-3 space-y-2 rounded-xl bg-surface-2 p-3 text-sm">
                  <p className="flex items-center gap-1.5 text-base"><User size={16} className="shrink-0" /><b>{o.customerName || "Name not saved"}</b></p>
                  {o.pickup ? <p className="font-bold">Picks up at the counter · pays here</p> : <p className="flex items-start gap-1.5"><MapPin size={16} className="mt-0.5 shrink-0" />{o.address || "Address not saved"}</p>}
                  {o.mapsUrl && <a href={o.mapsUrl} target="_blank" rel="noreferrer" className="inline-block font-semibold text-brand underline">Open customer location on map</a>}
                  {o.note && <p className="text-muted">Note: {o.note}</p>}
                  {o.prepaid && (
                    <div className={cn("rounded-xl border-2 p-3", o.prepaid.confirmed ? "border-success/50 bg-success/10" : "border-warn bg-warn/10")}>
                      <p className="text-base font-black">{o.prepaid.confirmed ? `PAID BY ${o.prepaid.method.toUpperCase()} · checked` : `PAID BY ${o.prepaid.method.toUpperCase()}? Check before accepting`}</p>
                      <p className="mt-1">Amount: <b>{formatPKR(o.total)}</b> · Transaction ID: <b className="select-all font-mono text-base">{o.prepaid.ref}</b></p>
                      {o.prepaid.proofUrl
                        ? <a href={o.prepaid.proofUrl} target="_blank" rel="noreferrer" className="mt-2 inline-block font-semibold text-brand underline">Open payment screenshot</a>
                        : <p className="mt-1 text-muted">No screenshot sent: check the transaction ID in the {o.prepaid.method} app.</p>}
                      {!o.prepaid.confirmed && <p className="mt-1 text-xs text-muted">The rider collects no cash for this order once you accept it.</p>}
                    </div>
                  )}
                  <div className="grid gap-2 sm:grid-cols-2">
                    <a href={`tel:${o.phone}`} className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-surface font-semibold"><Phone size={18} />Call {o.phone}</a>
                    <a href={`https://wa.me/${phoneForWa(o.whatsapp)}?text=${encodeURIComponent(`Assalam o Alaikum ${o.customerName || ""}, CRSP se aap ka website order #${o.orderNo} mila hai.`)}`} target="_blank" rel="noreferrer"
                      className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-[#25D366] font-bold text-white"><WhatsAppIcon size={22} />Chat on WhatsApp · {o.whatsapp}</a>
                  </div>
                </div>
                {!o.pickup && <p className="mt-3 flex justify-between text-sm"><span className="text-muted">Delivery charge (in the total)</span><b className="tabular-nums">{o.deliveryCharge ? formatPKR(o.deliveryCharge) : "Free"}</b></p>}
                {o.state === "new" && !o.prepaid && (
                  <Button variant="secondary" size="lg" className="mt-3 w-full" disabled={busy} onClick={() => { setOpen(false); onEdit(o.orderId); }}><Pencil size={18} />{o.pickup ? "Edit items" : "Edit items / delivery charge"}</Button>
                )}
                {o.state === "new" && (
                  <div className="mt-3 grid grid-cols-[1fr_auto] gap-2">
                    <Button variant="success" size="lg" disabled={busy} onClick={() => { if (!o.prepaid || confirm(`Did ${formatPKR(o.total)} arrive in ${o.prepaid.method} with transaction ID ${o.prepaid.ref}?`)) decide(o.orderId, "accept"); }}>{o.prepaid ? "Payment received · Accept order" : "Accept order"}</Button>
                    <Button variant="danger" size="lg" disabled={busy} onClick={() => { if (confirm(o.prepaid ? `Reject website order #${o.orderNo}? If the customer's money did arrive, send it back to them.` : `Reject website order #${o.orderNo}?`)) decide(o.orderId, "reject"); }}>Reject</Button>
                  </div>
                )}
                {o.state === "accepted" && (
                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    {o.pickup && (o.paid
                      ? <p className="flex h-12 items-center justify-center rounded-xl bg-success/15 font-bold text-success sm:col-span-2">Collected and paid</p>
                      : <Button variant="success" size="lg" className="sm:col-span-2" disabled={busy} onClick={() => startBusy(async () => { const r = await markPickupPaid(o.orderId); setMsg(r.ok ? `#${o.orderNo} paid and collected` : r.error); await refresh(); })}>Customer paid {formatPKR(o.total)} · collected</Button>)}
                    <Button variant={o.pickup ? "secondary" : "success"} size="lg" disabled={busy} onClick={() => { setOpen(false); onEdit(o.orderId); }}><Pencil size={18} />{o.pickup ? "Edit items" : "Edit items / delivery charge"}</Button>
                    <Button variant="secondary" size="lg" disabled={busy} onClick={() => setDetails(o)}><User size={18} />{o.pickup ? "Edit name / phone" : "Edit name / phone / address"}</Button>
                    <Button variant="secondary" size="lg" disabled={busy} onClick={() => print(o.orderId, false)}><Printer size={18} />Print kitchen + receipt</Button>
                    <Button variant="secondary" size="lg" disabled={busy} onClick={() => print(o.orderId, true)}><Printer size={18} />Receipt only</Button>
                  </div>
                )}
              </div>
            ))}
          </div>
          {details && (
            <EditCustomerDialog orderId={details.orderId} orderNo={details.orderNo} initial={{ name: details.customerName, phone: details.phone, address: details.address }}
              onClose={() => setDetails(null)} onSaved={(reprint) => { const id = details.orderId; setDetails(null); void refresh(); if (reprint) print(id, true); }} />
          )}
        </Modal>
      )}
    </>
  );
}
