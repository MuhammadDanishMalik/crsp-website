"use client";
/* eslint-disable @next/next/no-img-element */
import { useEffect, useRef, useState } from "react";
import { Bike, Check, Phone, Star, X } from "lucide-react";
import { SHOP_PHONE } from "@/lib/domain/contact";
import { formatPKR } from "@/lib/domain/money";
import { WhatsAppIcon } from "@/components/brand/whatsapp-icon";
import { guestOrders, type Basket, type Receipt } from "@/lib/website/guest-order";

export type Shown = { id: string; orderNo: string; total: number; receipt: Receipt | null; basket?: Basket; paidWith?: string | null; sameBasket?: boolean };

const call = `tel:${SHOP_PHONE.replace(/\s/g, "")}`;
const whatsapp = (orderNo?: string) => `https://wa.me/92${SHOP_PHONE.replace(/\D/g, "").replace(/^0/, "")}${orderNo ? `?text=${encodeURIComponent(`About my order ${orderNo}`)}` : ""}`;
const final = (r: Receipt) => r.state === "rejected" || r.cancelled || r.done;

/** The saved order, asked for again every 15 s while it waits for the shop and every 30 s after that, while it can still change (only while the page is in front). */
function useReceipt(id: string, first: Receipt | null) {
  const [receipt, setReceipt] = useState(first);
  useEffect(() => {
    let stop = false, timer: ReturnType<typeof setTimeout> | undefined, left = 480, waiting = true; // at least 2 hours
    const tick = async () => {
      clearTimeout(timer);
      if (document.visibilityState === "visible") {
        const c = await guestOrders.check(id);
        if (stop) return;
        if (c?.found) { setReceipt(c.receipt); waiting = c.receipt.state === "new"; if (final(c.receipt)) return; }
      }
      if (--left > 0) timer = setTimeout(tick, waiting ? 15_000 : 30_000);
    };
    const back = () => { if (document.visibilityState === "visible") void tick(); };
    document.addEventListener("visibilitychange", back);
    void tick();
    return () => { stop = true; clearTimeout(timer); document.removeEventListener("visibilitychange", back); };
  }, [id]);
  return receipt;
}

/** One line about where the order stands. Never calls it a success when it is not. */
function headline(r: Receipt | null) {
  if (r?.state === "rejected") return { title: "Order not accepted", status: "The kitchen could not take this order", tone: "bg-red-50 text-red-800", bad: true };
  if (r?.cancelled) return { title: "Order cancelled", status: "This order was cancelled", tone: "bg-red-50 text-red-800", bad: true };
  if (r?.done) return { title: "Order complete", status: r.pickup ? "Collected" : "Delivered", tone: "bg-emerald-50 text-emerald-800", bad: false };
  if (r?.state === "accepted") return { title: "Your order has been confirmed", status: "The kitchen is preparing your food", tone: "bg-emerald-50 text-emerald-800", bad: false };
  return { title: "Order received", status: "Your order is pending confirmation", tone: "bg-amber-50 text-amber-900", bad: false };
}

/** Money: says "paid" only when the shop has it. */
function paymentLine(r: Receipt | null, total: number, paidWith?: string | null) {
  const sum = formatPKR(r?.total ?? total), by = r?.paidBy ?? paidWith;
  const how = r?.payment ?? (by ? "checking" : "cod");
  if (r?.state === "rejected" || r?.cancelled) return by ? { title: "About your payment", text: `If you sent ${sum} by ${by}, please call or WhatsApp us.` } : { title: "Nothing to pay", text: "You have not paid anything for this order." };
  if (how === "confirmed") return { title: `${sum} paid by ${by}`, text: "We have checked your payment." };
  if (how === "checking") return { title: `${sum} by ${by}: being checked`, text: "Your payment is not confirmed yet. We check it before the kitchen accepts." };
  if (r?.paid) return { title: `${sum} paid`, text: "Thank you." };
  return { title: `${sum} · cash on delivery`, text: r?.pickup ? "Not paid yet. Pay at the counter when you collect." : "Not paid yet. Pay the rider when your food arrives." };
}

const CONTACT_MINUTES = "15 to 20";
const NEXT = (r: Receipt | null) =>
  r?.state === "rejected" || r?.cancelled ? ["Please call or WhatsApp us and we will help you."]
    : r?.done ? ["Enjoy your food!"]
      : r?.state === "accepted" ? [`We will contact you soon, in about ${CONTACT_MINUTES} minutes. Keep your phone nearby.`, r.pickup ? "Show this receipt at the counter when you collect." : "The rider may call you for directions."]
        : [`We will contact you in about ${CONTACT_MINUTES} minutes to confirm. Keep your phone nearby.`, "This page changes by itself when your order is confirmed.", "No need to order again: we already have it.", "To see it again on this phone, use “Your order” at the bottom of the page."];

function Steps({ r }: { r: Receipt | null }) {
  const at = r?.done ? 3 : r?.state === "accepted" ? 2 : 1;
  return (
    <ol className="grid grid-cols-3 text-center text-xs font-bold">
      {["Received", "Confirmed", r?.pickup ? "Collected" : "Delivered"].map((label, n) => (
        <li key={label} aria-current={n === at - 1 ? "step" : undefined} className="relative">
          {n > 0 && <span aria-hidden className={`absolute right-1/2 top-3.5 h-0.5 w-full ${n < at ? "bg-emerald-500" : "bg-zinc-200"}`} />}
          <span className={`relative z-10 mx-auto flex h-7 w-7 items-center justify-center rounded-full ${n < at ? "bg-emerald-600 text-white" : "border-2 border-zinc-200 bg-white text-zinc-400"}`}>{n < at ? <Check size={16} aria-hidden /> : n + 1}</span>
          <span className={`mt-1 block ${n < at ? "text-zinc-900" : "text-zinc-400"}`}>{label}</span>
        </li>
      ))}
    </ol>
  );
}

/** While the shop has not answered yet: a rider going back and forth. It only moves with transform, so it stays smooth on cheap phones. */
function Pending() {
  return (
    <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-4 text-center">
      <div aria-hidden className="relative mx-auto h-9 max-w-64 overflow-hidden">
        <span className="absolute inset-x-0 bottom-0 border-b-2 border-dashed border-amber-300" />
        <span className="crsp-ride"><Bike size={30} className="text-[#d62828]" /></span>
      </div>
      <p role="status" aria-live="polite" className="mt-3 text-lg font-black text-amber-950">Your order is pending confirmation</p>
      <p className="text-sm font-semibold text-amber-900">We will contact you in about {CONTACT_MINUTES} minutes.</p>
    </div>
  );
}

/** The bill of a confirmed order, drawn like the paper slip from the till. */
function Slip({ r }: { r: Receipt }) {
  const when = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Karachi", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(r.createdAt));
  return (
    <section aria-label="Receipt" className="crsp-slip px-5 pb-8 pt-5 text-sm text-zinc-800">
      <div className="text-center">
        <p className="text-xl font-black tracking-wide text-[#d62828]">CRSP</p>
        <p className="text-xs text-zinc-500">{SHOP_PHONE}</p>
      </div>
      <div className="mt-3 flex justify-between border-y border-dashed border-zinc-300 py-2 text-xs"><b>Order {r.orderNo}</b><span>{when}</span></div>
      <ul className="mt-3 space-y-1.5">
        {r.items.map((i, n) => (
          <li key={n} className="flex justify-between gap-3">
            <span className="min-w-0"><b>{i.qty} ×</b> {i.name}{i.mods.length > 0 && <span className="block text-xs text-zinc-500">{i.mods.join(", ")}</span>}</span>
            <span className="shrink-0 tabular-nums">{formatPKR(i.total)}</span>
          </li>
        ))}
      </ul>
      <Sums r={r} />
      <p className="mx-auto mt-4 w-fit -rotate-3 rounded-lg border-2 border-emerald-600 px-4 py-1 text-base font-black uppercase tracking-widest text-emerald-700">{r.done ? "Complete" : "Confirmed"}</p>
    </section>
  );
}

function Sums({ r }: { r: Receipt }) {
  return (
    <dl className="mt-3 space-y-1 border-t border-dashed border-zinc-300 pt-3 text-sm">
      {(r.discount > 0 || r.delivery > 0) && <div className="flex justify-between"><dt>Subtotal</dt><dd className="tabular-nums">{formatPKR(r.subtotal)}</dd></div>}
      {r.discount > 0 && <div className="flex justify-between text-emerald-700"><dt>Discount</dt><dd className="tabular-nums">− {formatPKR(r.discount)}</dd></div>}
      {!r.pickup && <div className="flex justify-between"><dt>Delivery</dt><dd className="tabular-nums">{r.delivery > 0 ? formatPKR(r.delivery) : "Free"}</dd></div>}
      <div className="flex justify-between text-base font-black"><dt>Total</dt><dd className="tabular-nums">{formatPKR(r.total)}</dd></div>
    </dl>
  );
}

/** The confirmation of a saved order. Closed only by a button, so a stray tap does not lose it. */
export function OrderConfirmation({ order, onClose, rateUrl }: { order: Shown; onClose: () => void; rateUrl: string }) {
  const r = useReceipt(order.id, order.receipt);
  const head = headline(r), pay = paymentLine(r, order.total, order.paidWith), orderNo = r?.orderNo ?? order.orderNo;
  const items: { name: string; qty: number; mods: string[]; total: number | null }[] = r?.items ?? order.basket?.items.map((i) => ({ ...i, total: null })) ?? [];
  const waiting = !head.bad && (!r || r.state === "new") && !r?.done;
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { title.current?.focus(); }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="order-title" className="flex max-h-[94dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl motion-safe:animate-[fadeUp_.35s_ease-out] sm:rounded-3xl">
        <div className="overflow-y-auto overscroll-contain">
          <div className={`relative px-5 pb-5 pt-5 text-center ${head.bad ? "bg-zinc-100" : "bg-[#fbf5ea]"}`}>
            <button onClick={onClose} aria-label="Close" className="absolute right-3 top-3 flex h-11 w-11 items-center justify-center rounded-full hover:bg-black/5"><X /></button>
            {!head.bad && <img src="/site/thankyou.png" alt="Thank you" width={640} height={545} className="mx-auto h-28 w-auto object-contain sm:h-32" />}
            <h2 id="order-title" ref={title} tabIndex={-1} className={`text-3xl font-black outline-none ${head.bad ? "mt-8 text-zinc-900" : "mt-2 text-[#d62828]"}`}>{head.title}</h2>
            <p className="mt-2 text-xs font-bold uppercase tracking-[.18em] text-zinc-500">Order number</p>
            <p className="select-all text-4xl font-black tabular-nums tracking-tight text-zinc-900">{orderNo}</p>
          </div>
          <div aria-hidden className="relative h-3 overflow-hidden"><div className="crsp-checker" /></div>
          <div className="space-y-4 p-5">
            {waiting ? <Pending /> : <p role="status" aria-live="polite" className={`rounded-xl px-3 py-2.5 text-center text-sm font-bold ${head.tone}`}>{head.status}</p>}
            {!head.bad && <Steps r={r} />}
            {order.sameBasket === false && <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm font-semibold text-amber-900">This is the order we already received. Changes you made to your basket afterwards are not part of it.</p>}
            {r && !waiting && !head.bad ? <Slip r={r} /> : <div className="rounded-2xl border border-zinc-200 p-4">
              <p className="text-sm font-black">Your order</p>
              <ul className="mt-2 space-y-1.5 text-sm">
                {items.map((i, n) => (
                  <li key={n} className="flex justify-between gap-3">
                    <span className="min-w-0"><b>{i.qty} ×</b> {i.name}{i.mods.length > 0 && <span className="block text-xs text-zinc-500">{i.mods.join(", ")}</span>}</span>
                    {i.total != null && <span className="shrink-0 tabular-nums">{formatPKR(i.total)}</span>}
                  </li>
                ))}
              </ul>
              {r && <Sums r={r} />}
            </div>}
            <div className="rounded-2xl bg-[#fff7e0] p-4">
              <p className="font-black">{pay.title}</p>
              <p className="text-sm text-zinc-700">{pay.text}</p>
            </div>
            <div>
              <p className="text-sm font-black">What happens next</p>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-zinc-700">{NEXT(r).map((t) => <li key={t}>{t}</li>)}</ul>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <a href={whatsapp(orderNo)} target="_blank" rel="noreferrer" className="flex h-12 items-center justify-center gap-2 rounded-full border border-zinc-300 text-sm font-bold"><WhatsAppIcon size={18} />WhatsApp us</a>
              <a href={call} className="flex h-12 items-center justify-center gap-2 rounded-full border border-zinc-300 text-sm font-bold"><Phone size={16} />Call us</a>
            </div>
            {!head.bad && <a href={rateUrl} target="_blank" rel="noreferrer" className="flex h-11 items-center justify-center gap-2 text-sm font-bold text-amber-800"><Star size={16} fill="currentColor" />Rate us on Google</a>}
          </div>
        </div>
        <div className="border-t border-zinc-200 p-3"><button onClick={onClose} className="h-12 w-full rounded-full bg-zinc-900 font-bold text-white active:scale-[.99]">Done</button></div>
      </div>
    </div>
  );
}

/** Bottom bar after the confirmation is closed, or when the customer comes back: the order stays one tap away. */
export function OrderBar({ id, orderNo, onView, onDismiss }: { id: string; orderNo: string; onView: (o: Shown) => void; onDismiss: () => void }) {
  const r = useReceipt(id, null);
  const head = headline(r);
  return (
    <div className="fixed inset-x-3 bottom-3 z-40 mx-auto flex max-w-md items-center gap-2 rounded-2xl border border-zinc-200 bg-white p-2.5 shadow-xl">
      <div className="min-w-0 flex-1 pl-1">
        <p className="font-black">Your order {orderNo}</p>
        <p className={`truncate text-xs font-semibold ${head.bad ? "text-red-700" : "text-zinc-600"}`}>{!r ? "Checking its status…" : r.state === "accepted" && !head.bad && !r.done ? "Your order has been confirmed" : head.status}</p>
      </div>
      <button onClick={() => onView({ id, orderNo, total: r?.total ?? 0, receipt: r })} disabled={!r} className="h-11 rounded-full bg-[#d62828] px-5 text-sm font-bold text-white">View</button>
      <button onClick={onDismiss} aria-label="Dismiss" className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-zinc-100"><X size={18} /></button>
    </div>
  );
}
