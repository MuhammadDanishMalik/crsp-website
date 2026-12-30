"use client";
import { desktopBridge, printNote } from "@/lib/desktop";
import { deliveryChargeFor } from "@/lib/domain/delivery";
import { openingOfferBps } from "@/lib/domain/opening-offer";
import { markNoDiscount } from "@/lib/domain/discount-scope";
import { useMemo, useState, useTransition, useRef, useEffect } from "react";
import { useTranslations } from "next-intl";
import { Banknote, CreditCard, Landmark, Smartphone, QrCode, Printer } from "lucide-react";
import { createOrder } from "@/lib/actions/orders";
import { canReachServer } from "@/lib/desktop";
import { lookupCustomer } from "@/lib/actions/customers";
import { CustomerNoteBox } from "./customer-note";
import { digitOf, isTyping, useKeys } from "./shortcuts";
import { getKotJobs, getReceiptData, getReceiptPrintJob } from "@/lib/actions/print";
import { printInBrowser } from "@/lib/print/browser-print";
import { reloadClean } from "@/components/update-banner";
import { printMode, sendToBridge } from "@/lib/adapters/printers/bridge-client";
import { computeTotals } from "@/lib/domain/pricing";
import { formatPKR } from "@/lib/domain/money";
import { cashMistake, quickCashOptions, splitEqually } from "@/lib/domain/payments";
import { maxRedeemablePoints, redeemValue } from "@/lib/domain/loyalty";
import { lineTotal } from "@/lib/domain/pricing";
import { useCart } from "@/lib/stores/cart";
import { broadcastCart } from "@/lib/stores/cart-channel";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Numpad } from "@/components/pos/numpad";
import type { OfflineConfig } from "@/lib/offline/types";
import type { ReceiptData } from "@/lib/queries/receipt";
import { enqueue, nextLocalNo } from "@/lib/offline/outbox";
import { localReceipt } from "@/lib/offline/local-receipt";
import { printOffline } from "@/lib/offline/print-local";
import { businessDate } from "@/lib/domain/dates";
import { cn } from "@/lib/utils";
import type { PosMenu } from "@/lib/queries/menu";
import type { Me } from "./types";

type Method = "cash" | "card" | "jazzcash" | "easypaisa" | "raast" | "bank_transfer";
type Entry = { method: Method; amount: number; tendered?: number; approvalCode?: string; cardBrand?: "visa" | "mastercard" | "unionpay" | "paypak"; referenceNo?: string };

const METHODS: { id: Method; label: string; icon: React.ReactNode }[] = [
  { id: "cash", label: "cash", icon: <Banknote /> }, { id: "card", label: "card", icon: <CreditCard /> },
  { id: "jazzcash", label: "JazzCash", icon: <Smartphone /> }, { id: "easypaisa", label: "Easypaisa", icon: <Smartphone /> },
  { id: "raast", label: "Raast QR", icon: <QrCode /> }, { id: "bank_transfer", label: "Bank transfer", icon: <Landmark /> },
];
const BRANDS = ["visa", "mastercard", "unionpay", "paypak"] as const;

export function PayDialog({ menu, me, offline, online, onClose, onFinished }: { menu: PosMenu; me: Me; offline: OfflineConfig; online: boolean; onClose: () => void; onFinished: () => void }) {
  const cart = useCart();
  const t = useTranslations("pay");
  // Offline: cash, plus card/wallet/transfer entered with a typed code (gateways need the internet).
  const available = METHODS.filter((m) => menu.paymentMethods.includes(m.id) && (online || m.id === "cash" || (menu.paymentProviders[m.id] ?? "manual") === "manual"));
  const [method, setMethod] = useState<Method>(available[0]?.id ?? "cash");
  const [entries, setEntries] = useState<Entry[]>([]);
  const [digits, setDigits] = useState("");
  const [code, setCode] = useState("");
  const [brand, setBrand] = useState<(typeof BRANDS)[number]>("visa");
  const [error, setError] = useState("");
  const [split, setSplit] = useState<null | { mode: "equal"; n: number } | { mode: "items" }>(null);
  const [itemTarget, setItemTarget] = useState<number | null>(null);
  const [picked, setPicked] = useState<Record<string, number>>({});
  const [pending, start] = useTransition();
  // Known customer (by phone): fill the name, points and show their saved note.
  const findCustomer = async (phone: string) => {
    if (!online || phone.replace(/\D/g, "").length < 7) return;
    const c = await lookupCustomer(phone);
    if (!c) return setKnown(null);
    cart.set({ customerName: useCart.getState().customerName || c.name, deliveryAddress: useCart.getState().deliveryAddress || (cart.orderType === "delivery" ? c.address : ""), customerPoints: c.points, customerNote: c.notes, customerId: c.id });
    setKnown({ orders: c.orders, last: c.lastOrder, address: c.address });
  };
  const [known, setKnown] = useState<null | { orders: number; last: string; address: string }>(null); // a returning customer
  const [done, setDone] = useState<null | { orderId: string; orderNo: string; change: number; printMsg: string; offline?: boolean; receipt?: ReceiptData }>(null);

  // Cold drinks (Beverages) are other companies' products: no discount applies to them.
  const catName = useMemo(() => { const c = new Map(menu.categories.map((x) => [x.id, x.name])); const i = new Map(menu.items.map((x) => [x.id, c.get(x.categoryId)])); return (id: string) => i.get(id); }, [menu]);
  const priced = useMemo(() => markNoDiscount(cart.lines, catName), [cart.lines, catName]);
  const rawSubtotal = cart.lines.reduce((a, l) => a + lineTotal(l), 0);
  const deliveryCharge = deliveryChargeFor(cart.orderType, rawSubtotal, cart.deliveryCharge);
  const dominant = entries.length ? [...entries].sort((a, b) => b.amount - a.amount)[0].method : method;
  const redeem = useMemo(() => {
    if (!cart.redeem || !menu.loyalty) return { points: 0, value: 0 };
    const base = computeTotals({ lines: priced, discount: cart.discount ?? (online && openingOfferBps() ? { kind: "percent", value: openingOfferBps() } : null), orderType: cart.orderType, taxRules: [] });
    const payable = base.subtotal - base.discountTotal;
    const points = maxRedeemablePoints(cart.customerPoints, payable, menu.loyalty);
    return { points, value: redeemValue(points, payable, menu.loyalty) };
  }, [cart.redeem, priced, cart.discount, online, openingOfferBps(), cart.orderType, cart.customerPoints, menu.loyalty]);
  // Opening-week offer: the server applies it when no other discount is set (not to offline sales).
  const autoDiscount = online && !cart.discount && openingOfferBps() ? ({ kind: "percent", value: openingOfferBps() } as const) : null;
  const totals = useMemo(
    () => computeTotals({ lines: priced, discount: cart.discount ?? autoDiscount, orderType: cart.orderType, paymentMethod: dominant, taxRules: menu.taxRules, serviceChargeBps: menu.serviceChargeBps, deliveryCharge, loyaltyDiscount: redeem.value }),
    [priced, cart.discount, autoDiscount, cart.orderType, dominant, menu, deliveryCharge, redeem.value],
  );
  const canRedeem = !!menu.loyalty && cart.customerPoints >= menu.loyalty.minRedeemPoints;
  const paid = entries.reduce((a, e) => a + e.amount, 0);
  const remaining = Math.max(0, totals.total - paid);
  const typed = digits ? Math.round(Number(digits) * 100) : 0; // rounded: 603.2 * 100 is not an integer in floating point

  // What the current payer owes: whole remainder, or their share when splitting the bill.
  const target = (() => {
    if (split?.mode === "equal") {
      const shares = splitEqually(totals.total, split.n);
      return entries.length >= shares.length - 1 ? remaining : Math.min(shares[entries.length], remaining);
    }
    if (split?.mode === "items" && itemTarget) return Math.min(itemTarget, remaining);
    return remaining;
  })();

  const current: Entry | null = (() => {
    if (remaining === 0) return null;
    if (method === "cash") {
      const tendered = typed || target;
      return { method, tendered, amount: Math.min(tendered, target) };
    }
    const amount = Math.min(typed || target, remaining);
    return { method, amount, approvalCode: code.trim() || undefined, referenceNo: code.trim() || undefined, cardBrand: method === "card" ? brand : undefined };
  })();
  const viaGateway = method !== "cash" && (menu.paymentProviders[method] ?? "manual") !== "manual";
  const needsCode = method !== "cash" && !viaGateway;
  const currentValid = !current || !needsCode || code.trim().length >= 3;
  const currentCovers = !!current && current.amount >= remaining;
  const wrongCash = current?.method === "cash" ? cashMistake(current.amount, current.tendered ?? current.amount) : null;

  const addPartial = () => {
    if (!current || !currentValid) return setError(needsCode ? "Enter the approval / reference number" : "");
    if (wrongCash) return; // the reason is already on the screen
    if (current.amount >= remaining) return;
    setEntries((e) => [...e, current]); setDigits(""); setCode(""); setError(""); setItemTarget(null); setPicked({});
  };

  const complete = (cod = false) => {
    const all = cod ? [] : current ? [...entries, current] : entries;
    if (!cod && current && !currentValid) return setError("Enter the approval / reference number");
    if (!cod && wrongCash) return; // the reason is already on the screen
    if (cart.orderType === "delivery" && !cart.deliveryAddress.trim()) return setError("Enter the delivery address");
    setError("");
    const payload = {
      clientId: cart.clientId, type: cart.orderType, tableNo: cart.tableNo || undefined, customerPhone: cart.customerPhone || undefined,
      customerName: cart.customerName || undefined, deliveryAddress: cart.deliveryAddress || undefined, deliveryZoneId: cart.deliveryZoneId ?? undefined,
      aggregatorName: cart.aggregatorName || undefined, cod: cod || undefined, deliveryCharge: cart.orderType === "delivery" ? deliveryCharge : undefined, redeemPoints: redeem.points || undefined,
      lines: cart.lines.map((l) => ({ itemId: l.itemId, quantity: l.quantity, modifierIds: l.modifiers.map((m) => m.id), note: l.note || undefined })),
      discount: cart.discount ? { kind: cart.discount.kind, value: cart.discount.value, reason: cart.discount.reason, code: cart.discount.code, overrideToken: cart.discount.overrideToken } : null,
      payments: all.map((e) => ({ method: e.method, amount: e.amount, tendered: e.tendered, approvalCode: e.approvalCode, cardBrand: e.cardBrand, referenceNo: e.method === "raast" || e.method === "bank_transfer" ? e.referenceNo : undefined })),
    };
    const saveOffline = async () => {
      if (deliveryCharge > 0) return setError("A delivery charge needs the internet. Set it to 0 to save this order offline.");
      if (cart.discount || cod || redeem.points) return setError("Discounts, points and cash-on-delivery need the internet. Remove them to continue offline.");
      const createdAt = new Date().toISOString();
      const localNo = await nextLocalNo(offline.prefix, businessDate());
      const lr = localReceipt({ cfg: offline, localNo, createdAt, type: cart.orderType, tableNo: cart.tableNo || null, lines: cart.lines, taxRules: menu.taxRules, serviceChargeBps: menu.serviceChargeBps, payments: all, customer: { name: cart.customerName, phone: cart.customerPhone }, address: cart.deliveryAddress });
      const offlinePayload = { ...payload, offline: { localNo, createdAt, shiftId: offline.shiftId, staffId: offline.staffId, staffName: offline.staffName, lines: cart.lines.map((l) => ({ itemId: l.itemId, basePrice: l.basePrice, modifiers: l.modifiers.map((m) => ({ id: m.id, priceDelta: m.priceDelta })) })) } };
      await enqueue({ clientId: cart.clientId, localNo, createdAt, status: "queued", error: "", attempts: 0, payload: offlinePayload, total: lr.total, summary: cart.lines.map((l) => `${l.quantity}× ${l.name}`).join(", ") });
      const printMsg = await printOffline(offline, lr.receipt, cart.lines, menu.items, all.some((e) => e.method === "cash"));
      broadcastCart({ lines: [], subtotal: 0, discount: 0, tax: 0, total: lr.total, status: "paid", orderNo: localNo, change: lr.change });
      setDone({ orderId: cart.clientId, orderNo: localNo, change: lr.change, printMsg, offline: true, receipt: lr.receipt });
    };
    start(async () => {
      if (!canReachServer()) return saveOffline();
      let r: Awaited<ReturnType<typeof createOrder>>;
      try { r = await createOrder(payload); } catch (e) {
        // This page is older than the server (a new version was deployed while it stayed open): it cannot talk to it any more. Reload instead of pretending to be offline.
        if (e instanceof Error && /server action/i.test(`${e.name} ${e.message}`) && canReachServer()) { setError("The app was updated. Reloading to the new version, then press Pay again."); setTimeout(() => void reloadClean(), 1500); return; }
        return saveOffline(); // the request never reached the server: keep the sale on this device
      }
      if (!r.ok) return setError(r.error);
      broadcastCart({ lines: [], subtotal: 0, discount: 0, tax: 0, total: totals.total, status: "paid", orderNo: r.orderNo, change: r.change });
      // The sale is saved: show "paid" at once and print in the background (a print dialog must not keep the cashier waiting on "Saving…").
      setDone({ orderId: r.orderId, orderNo: r.orderNo, change: r.change, printMsg: "Printing…", receipt: r.receipt });
      // Printing (building the slips and opening the print dialog) starts only after the browser has painted the "Paid" screen: window.print() blocks the page while its dialog is open.
      const receipt = r.receipt, orderId = r.orderId;
      requestAnimationFrame(() => setTimeout(() => { void printReceipt(orderId, false, undefined, receipt).then((msg) => setDone((d) => (d ? { ...d, printMsg: msg } : d))); }, 60));
    });
  };

  // Keyboard: digits type the cash received, Enter completes (customer details can simply be skipped), Tab moves into them.
  const phoneRef = useRef<HTMLInputElement>(null);
  const newOrder = () => { cart.clear(); onFinished(); };
  const printAgain = async () => {
    if (!done) return;
    try { const data = done.receipt ?? (await getReceiptData(done.orderId)); if (data) await printInBrowser(data, { kitchen: true }); } catch { setDone((d) => (d ? { ...d, printMsg: "Could not print. Check the receipt printer." } : d)); }
  };
  useEffect(() => { if (cart.orderType === "delivery") phoneRef.current?.focus(); }, [cart.orderType]); // a delivery needs the phone and address
  useKeys((e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (done) {
      if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) newOrder(); }
      if (e.key.toLowerCase() === "p") { e.preventDefault(); void printAgain(); }
      return;
    }
    if (e.target instanceof HTMLTextAreaElement) return; // writing a customer note
    if (e.key === "Enter") { e.preventDefault(); if (!e.repeat && !pending && !(remaining > 0 && !currentCovers)) complete(); return; }
    if (isTyping(e.target)) return;
    const d = digitOf(e);
    if (d) { e.preventDefault(); setDigits((v) => (v + d).replace(/^0+(\d)/, "$1").slice(0, 7)); return; }
    if (e.key === "Backspace") { e.preventDefault(); setDigits((v) => v.slice(0, -1)); }
    if (e.key === "Delete") { e.preventDefault(); setDigits(""); }
    if (e.key === "Tab" && !e.shiftKey) { e.preventDefault(); phoneRef.current?.focus(); }
  });

  if (done) {
    return (
      <Modal title={`${t("order")} #${done.orderNo} ${done.offline ? t("savedOffline") : t("paid")}`} onClose={() => { cart.clear(); onFinished(); }} width="max-w-md">
        <div className="space-y-4 text-center">
          {done.change > 0 && (
            <div className="rounded-2xl bg-accent/20 p-5"><p className="text-sm uppercase tracking-wide text-muted">{t("changeDue")}</p><p className="text-5xl font-black tabular-nums">{formatPKR(done.change)}</p></div>
          )}
          {done.offline && <p className="rounded-xl bg-warn/15 p-3 text-sm text-warn">The server could not be reached, so this sale is saved on this device and will upload by itself as soon as the connection works. Card/wallet payments stay “pending verification” until a manager checks them.</p>}
          <p className="text-muted">{done.printMsg}</p>
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={printAgain}
              className="flex min-h-14 w-full flex-col items-center justify-center rounded-2xl bg-brand py-2 text-center text-brand-fg shadow-sm transition hover:opacity-95"
            >
              <div className="flex items-center gap-2 text-base font-bold">
                <Printer size={20} /> Print 2 Slips (Kitchen + Customer) <span className="text-xs opacity-70">[P]</span>
              </div>
              <span className="text-[11px] font-medium opacity-90">Kitchen slip first, then the customer receipt</span>
            </button>
            {!done.offline && printMode() === "bridge" && (
              <Button
                variant="secondary"
                size="md"
                className="w-full text-xs"
                onClick={async () =>
                  setDone({
                    ...done,
                    printMsg: await printReceipt(done.orderId, true),
                  })
                }
              >
                Send Direct ESC/POS to Local Bridge
              </Button>
            )}
          </div>
          <div className="flex gap-2">
            <a href="/orders" className="flex min-h-12 flex-1 items-center justify-center rounded-xl border border-border bg-surface-2 text-sm font-semibold text-foreground hover:bg-surface">View Orders Record</a>
            <Button size="xl" className="flex-[2]" onClick={newOrder}>{t("newOrder")} <span className="ml-2 text-xs opacity-70">Enter ↵</span></Button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title={`${t("title")} · ${formatPKR(totals.total)}`} onClose={onClose} width="max-w-4xl">
      {me.can.discount && online && (
        <div className="mb-2 flex items-center gap-3 rounded-2xl border border-border bg-surface-2 p-1.5">
          <span className="font-semibold">Discount</span>
          {[1000, 1500].map((bps) => {
            const on = cart.discount?.kind === "percent" && cart.discount.value === bps && cart.discount.reason?.startsWith("Quick ");
            return (
              <label key={bps} className={cn("flex h-8 cursor-pointer items-center gap-2 rounded-lg border-2 px-3 font-bold", on ? "border-brand bg-brand/15" : "border-border")}>
                <input type="checkbox" className="h-5 w-5" checked={!!on} onChange={(e) => cart.set({ discount: e.target.checked ? { kind: "percent", value: bps, reason: `Quick ${bps / 100}%`, label: `${bps / 100}% off` } : null })} />
                {bps / 100}%
              </label>
            );
          })}
          <span className="text-sm text-muted">Tick to give a discount. Cold drinks are never discounted.</span>
        </div>
      )}
      {cart.orderType === "delivery" && (
        <div className="mb-2 flex items-center gap-3 rounded-2xl border border-border bg-surface-2 p-2">
          <label htmlFor="delivery-charge" className="font-semibold">Delivery charge (Rs)</label>
          <Input id="delivery-charge" inputMode="numeric" className="w-32 text-lg font-bold" value={String(deliveryCharge / 100)}
            onChange={(e) => { const n = Number(e.target.value.replace(/\D/g, "") || 0); cart.set({ deliveryCharge: Math.min(n, 500) * 100 }); }} />
          <button type="button" onClick={() => cart.set({ deliveryCharge: 0 })} className="h-12 rounded-xl border border-border px-4 text-sm font-semibold text-danger hover:bg-surface">Remove charge</button>
          <button type="button" onClick={() => cart.set({ deliveryCharge: null })} className="text-sm text-muted underline">Auto (Rs 100 below Rs 1000, free from Rs 1000)</button>
        </div>
      )}
      <div className="mb-2 rounded-2xl border border-border bg-surface-2 p-1.5">
        <div className="grid grid-cols-[1.1fr_1fr_1.6fr] gap-2">
          <input ref={phoneRef} aria-label="Customer phone" placeholder="Phone (Tab)" inputMode="tel" value={cart.customerPhone} maxLength={20}
            className="min-h-11 w-full rounded-xl border border-border bg-surface px-3 outline-none focus:border-brand"
            onChange={(e) => { setKnown(null); cart.set({ customerPhone: e.target.value, customerNote: "", customerId: "" }); if (e.target.value.replace(/\D/g, "").length >= 11) void findCustomer(e.target.value); }}
            onBlur={() => void findCustomer(cart.customerPhone)} />
          <Input aria-label="Customer name" placeholder="Name" className="min-h-11 bg-surface" value={cart.customerName} maxLength={80} onChange={(e) => cart.set({ customerName: e.target.value })} />
          <Input aria-label="Customer address" className="min-h-11 bg-surface" placeholder={cart.orderType === "delivery" ? "Delivery address (required)" : "Address (optional)"} value={cart.deliveryAddress} maxLength={300} onChange={(e) => cart.set({ deliveryAddress: e.target.value })} />
        </div>
        {known && (
          <p className="mt-1.5 flex flex-wrap items-center gap-2 text-sm">
            <span className="rounded-full bg-accent/20 px-2 py-0.5 font-bold text-accent">{known.orders >= 10 ? "Gold VIP" : known.orders >= 5 ? "Silver Regular" : known.orders >= 2 ? "Bronze Friend" : "Known customer"}</span>
            <span>{known.orders} earlier order{known.orders === 1 ? "" : "s"}{known.last && ` · last ${known.last}`}</span>
            {known.address && known.address !== cart.deliveryAddress && <button type="button" onClick={() => cart.set({ deliveryAddress: known.address })} className="underline">Use address: {known.address.slice(0, 40)}</button>}
          </p>
        )}
        <CustomerNoteBox />
        <p className="mt-1 text-[11px] text-muted"><b>Enter</b> completes the order (skip these) · type numbers for cash received · <b>Tab</b> phone → name → address · <b>Esc</b> back</p>
      </div>
      <div className="grid grid-cols-[190px_1fr] gap-4">
        <div className="space-y-2">
          {available.map((m) => (
            <button key={m.id} onClick={() => { setMethod(m.id); setDigits(""); setCode(""); setError(""); }}
              className={cn("flex h-10 w-full items-center gap-3 rounded-xl border-2 px-3 font-semibold", method === m.id ? "border-brand bg-brand/15" : "border-border bg-surface-2")}>
              {m.icon}{m.label === "cash" || m.label === "card" ? t(m.label) : m.label}
            </button>
          ))}
          {me.can.split && !entries.length && (
            <div className="mt-2 space-y-1">
              <p className="text-sm font-semibold text-muted">{t("splitBill")}</p>
              <div className="flex gap-1">
                {[2, 3, 4].map((n) => <button key={n} onClick={() => setSplit(split?.mode === "equal" && split.n === n ? null : { mode: "equal", n })} className={cn("h-9 flex-1 rounded-xl border-2 font-semibold", split?.mode === "equal" && split.n === n ? "border-brand bg-brand/15" : "border-border bg-surface-2")}>÷{n}</button>)}
              </div>
              <button onClick={() => setSplit(split?.mode === "items" ? null : { mode: "items" })} className={cn("h-9 w-full rounded-xl border-2 font-semibold", split?.mode === "items" ? "border-brand bg-brand/15" : "border-border bg-surface-2")}>{t("byItems")}</button>
            </div>
          )}
          {entries.length > 0 && (
            <div className="mt-4 space-y-1 text-sm">
              <p className="font-semibold text-muted">Added</p>
              {entries.map((e, i) => (
                <button key={i} onClick={() => setEntries((x) => x.filter((_, j) => j !== i))} className="flex min-h-12 w-full justify-between rounded-lg bg-surface-2 px-3 py-2" title="Tap to remove">
                  <span className="capitalize">{e.method.replace("_", " ")}</span><span>{formatPKR(e.amount)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <div>
          <div className="mb-2 grid grid-cols-2 gap-2">
            <div className="rounded-2xl bg-surface-2 px-3 py-1.5"><p className="text-xs uppercase text-muted">{t("stillDue")}</p><p className="text-2xl font-black tabular-nums">{formatPKR(remaining)}</p></div>
            <div className="rounded-2xl bg-surface-2 px-3 py-1.5">
              <p className="text-xs uppercase text-muted">{split && target < remaining ? `${t("takePayer")} ${entries.length + 1}` : method === "cash" ? t("cashReceived") : t("amount")}</p>
              <p className="text-2xl font-black tabular-nums">{formatPKR(typed || target)}</p>
            </div>
          </div>
          {method === "cash" && current && (
            <>
              <div className="mb-1 flex gap-2">
                <button className="h-9 flex-1 rounded-xl bg-accent/20 font-bold" onClick={() => setDigits(String(target / 100))}>{t("exact")}</button>
                {[500, 1000, 5000].map((n) => <button key={n} className="h-9 flex-1 rounded-xl bg-surface-2 font-bold" onClick={() => setDigits(String(n))}>Rs {n}</button>)}
              </div>
              {wrongCash ? <p role="alert" className="mb-1 rounded-xl bg-danger/15 p-2 text-sm font-bold text-danger">{wrongCash}</p> : <p className="mb-1 text-sm text-muted">{t("change")}: <b className="text-foreground">{formatPKR(Math.max(0, (current.tendered ?? 0) - current.amount))}</b>
                {quickCashOptions(target).length > 0 && <span className="ml-2">Suggested: {quickCashOptions(target).map((q) => formatPKR(q)).join(" · ")}</span>}</p>}
            </>
          )}
          {method === "card" && (
            <div className="mb-3 flex gap-2">{BRANDS.map((b) => <button key={b} onClick={() => setBrand(b)} className={cn("h-12 flex-1 rounded-xl border-2 text-sm font-semibold capitalize", brand === b ? "border-brand bg-brand/15" : "border-border bg-surface-2")}>{b}</button>)}</div>
          )}
          {viaGateway && <p className="mb-3 rounded-xl bg-accent/15 p-3 text-sm">The payment gateway confirms this payment automatically — no code to type.</p>}
          {needsCode && (
            <div className="mb-3">
              <Input value={code} onChange={(e) => setCode(e.target.value)} placeholder={method === "card" ? "Terminal approval code" : method === "raast" || method === "bank_transfer" ? "Transfer reference number" : "Transaction ID"} />
              {(method === "raast" || method === "bank_transfer") && <p className="mt-1 text-sm text-warn">Will be marked “pending verification” until a manager confirms the transfer.</p>}
            </div>
          )}
          {split?.mode === "items" && (
            <div className="mb-3 rounded-2xl bg-surface-2 p-3">
              <p className="mb-2 text-sm text-muted">Tap items this payer is paying for (share of tax and discounts included)</p>
              <div className="flex max-h-32 flex-col gap-1 overflow-y-auto">
                {cart.lines.map((l) => {
                  const n = picked[l.key] ?? 0;
                  return <button key={l.key} onClick={() => { const next = { ...picked, [l.key]: n >= l.quantity ? 0 : n + 1 }; setPicked(next); const sub = cart.lines.reduce((a, x) => a + (lineTotal({ ...x, quantity: next[x.key] ?? 0 })), 0); const all = cart.lines.reduce((a, x) => a + lineTotal(x), 0); setItemTarget(Math.round((sub * totals.total) / Math.max(all, 1)) || null); setDigits(""); }} className={cn("flex min-h-11 items-center justify-between rounded-lg px-3", n ? "bg-brand/20" : "bg-surface")}><span>{n}/{l.quantity} {l.name}</span><span>{formatPKR(lineTotal(l))}</span></button>;
                })}
              </div>
            </div>
          )}
          <Numpad compact onDigit={(d) => setDigits((v) => (v + d).replace(/^0+(\d)/, "$1").slice(0, 7))} onBackspace={() => setDigits((v) => v.slice(0, -1))} onClear={() => setDigits("")} />
          {online && canRedeem && (
            <label className="mt-3 flex items-center gap-3 rounded-xl bg-accent/15 p-3 text-sm font-semibold">
              <input type="checkbox" className="h-6 w-6" checked={cart.redeem} onChange={(e) => cart.set({ redeem: e.target.checked })} />
              Redeem points ({cart.customerPoints} available){redeem.points > 0 && ` — using ${redeem.points} = ${formatPKR(redeem.value)} off`}
            </label>
          )}
          {online && cart.orderType === "delivery" && entries.length === 0 && (
            <Button variant="secondary" size="lg" className="mt-3 w-full" disabled={pending || !cart.customerPhone} onClick={() => complete(true)}>
              Cash on delivery — rider collects {formatPKR(totals.total)}{!cart.customerPhone && " (add phone first)"}
            </Button>
          )}
          {error && <p className="mt-2 rounded-xl bg-danger/15 p-2 text-danger">{error}</p>}
          <div className="sticky -bottom-4 mt-1.5 flex gap-2 bg-surface py-1.5">
            {me.can.split && remaining > 0 && <Button variant="secondary" size="lg" disabled={!current || !!wrongCash || currentCovers || (method === "cash" ? (current.tendered ?? 0) < current.amount : false)} onClick={addPartial}>{split ? `${t("takePayer")} ${entries.length + 1}` : t("addPart")}</Button>}
            <Button variant="success" size="lg" className="flex-1 text-lg" disabled={pending || !!wrongCash || (remaining > 0 && !currentCovers)} onClick={() => complete()}>
              {pending ? t("saving") : t("complete")} <span className="ml-2 text-xs opacity-70">Enter ↵</span>
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

export async function printReceipt(orderId: string, reprint = false, changes?: { added: { name: string; qty: number; mods: string[]; note: string | null }[]; removed: { name: string; qty: number }[] }, preloaded?: ReceiptData): Promise<string> {
  const msgs: string[] = [];
  if (printMode() === "browser") { // default: the browser's own print dialog, any printer installed on this PC
    try {
      const data = preloaded ?? (await getReceiptData(orderId)); // a fresh sale brings its receipt along
      if (!data) return "Could not load the receipt to print";
      await printInBrowser(data, reprint ? { kitchen: false } : changes ? { changes } : { kitchen: true });
      return (desktopBridge() ? printNote() : "Print window opened: choose the receipt printer and press Print");
    } catch (e) { return desktopBridge() && e instanceof Error ? e.message : "Could not open the print window"; }
  }

  // 1st SLIP: Kitchen Order Ticket (KOT)
  if (!reprint && !changes) { // an edited order only needs the change slip + receipt, not every station ticket again
    const kots = await getKotJobs(orderId);
    if (kots.ok) {
      let failed = 0;
      for (const k of kots.jobs) for (let c = 0; c < k.copies; c++) {
        const r = await sendToBridge(k.target, Uint8Array.from(atob(k.data), (ch) => ch.charCodeAt(0)));
        if (!r.ok) failed++;
      }
      if (kots.jobs.length) msgs.push(failed ? `${failed} kitchen ticket(s) failed — kitchen sees it on the KDS` : "1. Kitchen ticket printed");
    }
  }

  // 2nd SLIP: Customer Receipt
  const job = await getReceiptPrintJob(orderId, reprint, changes);
  if (job.ok) {
    const r = await sendToBridge(job.target, Uint8Array.from(atob(job.data), (c) => c.charCodeAt(0)));
    msgs.push(r.ok ? (reprint ? "Receipt reprinted" : "2. Customer receipt printed") : `Receipt not printed (${r.error})`);
  } else msgs.push(`Receipt not printed: ${job.error}`);

  return msgs.join(" · ");
}
