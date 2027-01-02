"use client";
import { useRouter } from "next/navigation";
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Clock, LogOut, Search, Settings2, Star, Wifi, WifiOff, Wallet } from "lucide-react";
import { LogoutForm } from "@/components/logout-form";
import { useBranchEvents } from "@/lib/realtime/use-events";
import { canReachServer } from "@/lib/desktop";
import { useCart, type OrderType } from "@/lib/stores/cart";
import { formatPKR } from "@/lib/domain/money";
import { CategoryIcon } from "@/components/pos/icons";
import { cn } from "@/lib/utils";
import type { PosItem } from "@/lib/queries/menu";
import { CartPanel } from "./cart-panel";
import { ModifierSheet } from "./modifier-sheet";
import { PayDialog } from "./pay-dialog";
import { DiscountDialog } from "./discount-dialog";
import { OrderFieldsDialog } from "./order-fields";
import { HeldDialog } from "./held-dialog";
import { WebsiteTab } from "./website-orders";
import { SyncStatus } from "./sync-status";
import { HelpDialog, Key, digitOf, isTyping, slotKey, slotOf, useKeys } from "./shortcuts";
import { holdOrder, listHeld } from "@/lib/actions/hold";
import { loadOrderForEdit } from "@/lib/actions/order-items-edit";
import type { PosProps } from "./types";
import { ItemGridSkeleton } from "@/components/ui/skeleton";
import { Logo } from "@/components/brand/logo";
import { useLocale, useTranslations } from "next-intl";
import { LocaleToggle } from "@/components/locale-toggle";

const TYPES: { id: OrderType }[] = [{ id: "dine_in" }, { id: "takeaway" }, { id: "delivery" }, { id: "drive_thru" }]; // website orders have their own tab (see WebsiteTab)
const FAV = "__fav";

export function PosScreen({ menu, me, shiftOpenedAt, offline }: PosProps) {
  const cart = useCart();
  const router = useRouter();
  const t = useTranslations();
  const ur = useLocale() === "ur";
  const [cat, setCat] = useState<string>(FAV);
  const [q, setQ] = useState("");
  const [sheet, setSheet] = useState<PosItem | null>(null);
  const [paying, setPaying] = useState(false);
  const [discounting, setDiscounting] = useState(false);
  const [details, setDetails] = useState(false);
  const [help, setHelp] = useState(false);
  const [heldOpen, setHeldOpen] = useState(false);
  const [heldCount, setHeldCount] = useState(0);
  const [toast, setToast] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const online = useOnline();
  useEffect(() => { for (const p of ["/orders", "/delivery", "/shift"]) router.prefetch(p); }, [router]); // the header pages are ready before they are tapped
  // Instant sold-out / menu edits from the back office
  useBranchEvents((type) => {
    if (type === "menu.changed") router.refresh();
    if (me.can.hold) void listHeld().then((l) => setHeldCount(l.length));
  }, 30_000);
  useEffect(() => { if (me.can.hold) void listHeld().then((l) => setHeldCount(l.length)); }, [me.can.hold]);

  // Load an already-rung order into this screen (existing lines + / − and new items, then "Update order").
  const startEditing = (id: string) => {
    if (useCart.getState().lines.length && !confirm("The order on screen will be cleared to edit this one. Continue?")) return;
    void loadOrderForEdit(id).then((r) => {
      if (!r.ok) return setToast(r.error);
      if (r.blocked) return setToast(r.blocked);
      useCart.getState().startEdit({ orderId: id, orderNo: r.orderNo, lines: r.lines, deliveryCharge: r.deliveryCharge, waiting: r.waiting });
    });
  };
  // Orders page → "Edit": /order?edit=<id>, then the address bar is cleaned.
  const editStarted = useRef(false);
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("edit");
    if (!id || editStarted.current) return;
    editStarted.current = true;
    window.history.replaceState(null, "", "/order");
    startEditing(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const hold = async () => {
    const r = await holdOrder({
      type: cart.orderType, tableNo: cart.tableNo || undefined, customerPhone: cart.customerPhone || undefined, customerName: cart.customerName || undefined,
      deliveryAddress: cart.deliveryAddress || undefined, deliveryZoneId: cart.deliveryZoneId ?? undefined, aggregatorName: cart.aggregatorName || undefined,
      lines: cart.lines.map((l) => ({ itemId: l.itemId, quantity: l.quantity, modifierIds: l.modifiers.map((m) => m.id), note: l.note || undefined })),
    });
    setToast(r.ok ? `Held as ${r.ref}` : r.error);
    if (r.ok) { cart.clear(); setHeldCount((n) => n + 1); }
    setTimeout(() => setToast(""), 3000);
  };

  const types = TYPES.filter((x) => (x.id !== "delivery" || me.can.delivery));
  const soldOutText = t("pos.soldOut");
  const favs = useMemo(() => menu.items.filter((i) => i.isFavourite), [menu.items]);
  // The rail highlights the tapped category at once; the (possibly long) item grid catches up in the background, with a shimmer meanwhile.
  const dCat = useDeferredValue(cat), dQ = useDeferredValue(q);
  const switching = dCat !== cat || dQ !== q;
  const visible = useMemo(() => {
    const term = dQ.trim().toLowerCase();
    if (term) return menu.items.filter((i) => i.name.toLowerCase().includes(term) || i.barcode === term);
    if (dCat === FAV) return favs;
    return menu.items.filter((i) => i.categoryId === dCat);
  }, [menu.items, dCat, dQ, favs]);

  const pick = useCallback((item: PosItem) => { // stable identity: the memoised tiles are not redrawn on every cart change
    if (!item.available) return;
    if (item.groups.length) return setSheet(item);
    useCart.getState().add({ itemId: item.id, name: item.name, basePrice: item.price, quantity: 1, modifiers: [] });
  }, []);

  // Barcode scanner (keyboard wedge): digits + Enter in the search box adds the matching item.
  const onSearchKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { setQ(""); searchRef.current?.blur(); return; }
    if (e.key !== "Enter") return;
    e.preventDefault();
    const term = q.trim().toLowerCase();
    const hit = menu.items.find((i) => i.barcode && i.barcode === q.trim()) ?? (term ? menu.items.find((i) => i.available && i.name.toLowerCase().includes(term)) : undefined);
    if (hit) { pick(hit); setQ(""); searchRef.current?.blur(); }
  };

  const subtotal = cart.lines.reduce((a, l) => a + (l.basePrice + l.modifiers.reduce((x, m) => x + m.priceDelta, 0)) * l.quantity, 0);
  const needsDetails = cart.orderType === "dine_in" || cart.orderType === "online"; // delivery works like takeaway: its address is typed in the pay window
  const detailsOk = cart.orderType === "dine_in" ? !!cart.tableNo : true;
  const startPay = () => (needsDetails && !detailsOk ? setDetails(true) : setPaying(true));

  // The whole till can be run from the keyboard (list: Ctrl + ? ). Keys do nothing while a window is open: that window has its own.
  const tabs = [FAV, ...menu.categories.map((c) => c.id)];
  const openTab = (id: string) => { setCat(id); setQ(""); };
  useKeys((e) => {
    const ctrl = e.ctrlKey || e.metaKey;
    if (e.key === "F1" || (ctrl && (e.key === "?" || e.code === "Slash"))) { e.preventDefault(); setHelp((h) => !h); return; }
    if (e.defaultPrevented || document.querySelector("[role=dialog]")) return;
    const d = digitOf(e);
    if (ctrl && d) { e.preventDefault(); const id = tabs[slotOf(d)]; if (id) openTab(id); return; }
    if (ctrl && (e.key === "ArrowUp" || e.key === "ArrowDown")) { e.preventDefault(); openTab(tabs[(tabs.indexOf(cat) + (e.key === "ArrowDown" ? 1 : tabs.length - 1)) % tabs.length]); return; }
    if (e.key === "F2") { e.preventDefault(); searchRef.current?.focus(); return; }
    const types2: Record<string, OrderType> = { F6: "dine_in", F7: "takeaway", F9: "delivery", F3: "drive_thru" };
    if (types2[e.key]) { e.preventDefault(); cart.set({ orderType: types2[e.key] }); return; }
    if (e.key === "F4") { e.preventDefault(); if (cart.lines.length && !cart.edit) startPay(); return; }
    if (e.key === "F8") { e.preventDefault(); if (me.can.discount && cart.lines.length && !cart.edit) setDiscounting(true); return; }
    if (ctrl && e.key.toLowerCase() === "h") { e.preventDefault(); if (me.can.hold && cart.lines.length && !cart.edit) void hold(); return; }
    if (ctrl && (e.key === "Delete" || e.key === "Backspace")) { e.preventDefault(); if ((cart.lines.length || cart.edit) && confirm("Clear this order?")) cart.clear(); return; }
    if (ctrl || e.altKey || isTyping(e.target)) return;
    if (d) { e.preventDefault(); const item = visible[slotOf(d) + (e.shiftKey ? 10 : 0)]; if (item) pick(item); return; }
    const last = cart.lines.at(-1);
    if ((e.key === "+" || e.key === "=") && last) { e.preventDefault(); cart.setQty(last.key, last.quantity + 1); return; }
    if (e.key === "-" && last) { e.preventDefault(); cart.setQty(last.key, last.quantity - 1); return; }
    if (e.key === "Delete" && last) { e.preventDefault(); cart.remove(last.key); return; }
    if (e.key === "Enter") { e.preventDefault(); if (!e.repeat && cart.lines.length && !cart.edit) startPay(); }
  });

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-16 shrink-0 items-center gap-4 border-b border-border bg-surface px-4">
        <Logo height={34} />
        <div className="max-w-[150px] leading-tight 2xl:max-w-none"><p className="truncate font-bold">{me.branch}</p><p className="text-xs text-muted">{me.terminal}</p></div>
        <ShiftTimer since={shiftOpenedAt} />
        <div className="mx-auto flex gap-1 rounded-2xl bg-surface-2 p-1">
          {types.map((tp) => (
            <button key={tp.id} onClick={() => cart.set({ orderType: tp.id })}
              className={cn("flex h-12 flex-col items-center justify-center whitespace-nowrap rounded-xl px-3 font-semibold leading-tight transition", cart.orderType === tp.id ? "bg-brand text-brand-fg" : "text-muted hover:text-foreground")}>{t(`types.${tp.id}`)}<Key k={({ dine_in: "F6", takeaway: "F7", delivery: "F9", drive_thru: "F3", online: "" } as Record<string, string>)[tp.id]} /></button>
          ))}
          <WebsiteTab onEdit={startEditing} />
        </div>
        {needsDetails && (
          <button onClick={() => setDetails(true)} className={cn("h-12 rounded-xl border px-4 text-sm font-semibold", detailsOk ? "border-border" : "border-warn text-warn")}>
            {cart.orderType === "dine_in" ? (cart.tableNo ? `${t("pos.table")} ${cart.tableNo}` : t("pos.setTable")) : cart.orderType === "delivery" ? (detailsOk ? t("pos.deliverySet") : t("pos.addAddress")) : t("pos.platform")}
          </button>
        )}
        <SyncStatus online={online} onSynced={(n) => { setToast(`${n} ${t("sync.uploaded")}`); setTimeout(() => setToast(""), 4000); router.refresh(); }} />
        <span className={cn("flex items-center gap-1 text-sm", online ? "text-success" : "text-danger")}>{online ? <Wifi size={18} /> : <WifiOff size={18} />}{online ? t("pos.online") : t("pos.offline")}</span>
        {me.can.hold && <button onClick={() => setHeldOpen(true)} className="flex h-12 items-center gap-2 rounded-xl px-3 hover:bg-surface-2">{t("pos.held")}{heldCount > 0 && <span className="rounded-full bg-accent px-2 text-sm font-bold text-black">{heldCount}</span>}</button>}
        {me.can.deliveryBoard && <button onClick={() => router.push("/delivery")} className="flex h-12 items-center gap-2 rounded-xl px-3 hover:bg-surface-2">{t("pos.deliveries")}</button>}
        <button onClick={() => router.push("/orders")} className="flex h-12 items-center gap-2 rounded-xl px-3 hover:bg-surface-2">{t("pos.orders")}</button>
        {me.can.shift && <button onClick={() => router.push("/shift")} className="flex h-12 items-center gap-2 rounded-xl px-3 hover:bg-surface-2"><Wallet size={20} />{t("shift.shift")}</button>}
        {me.can.admin && <button onClick={() => router.push("/admin")} aria-label="Back office" className="flex h-12 w-12 items-center justify-center rounded-xl hover:bg-surface-2"><Settings2 size={20} /></button>}
        <LocaleToggle />
        <LogoutForm><button aria-label={t("common.signOut")} className="flex h-12 w-12 items-center justify-center rounded-xl hover:bg-surface-2"><LogOut size={20} /></button></LogoutForm>
      </header>

      <div className="flex min-h-0 flex-1">
        <nav className="scroll-thin flex w-28 shrink-0 flex-col gap-1 overflow-y-auto border-r border-border bg-surface p-1.5">
          <RailBtn hint="^1" active={cat === FAV && !q} onClick={() => openTab(FAV)} label={t("pos.bestSellers")} icon={<Star />} />
          {menu.categories.map((c, i) => (
            <RailBtn key={c.id} hint={slotKey(i + 1) ? `^${slotKey(i + 1)}` : ""} active={cat === c.id && !q} onClick={() => { setCat(c.id); setQ(""); }} label={ur && c.nameUr ? c.nameUr : c.name} icon={<CategoryIcon name={c.icon} />} />
          ))}
          <button onClick={() => setHelp(true)} title="Keyboard shortcuts (Ctrl + ?)" className="flex h-8 shrink-0 items-center justify-center gap-1 rounded-xl text-[10px] font-semibold text-muted hover:bg-surface-2">Keys <Key k="Ctrl ?" /></button>
        </nav>

        <main className="flex min-w-0 flex-1 flex-col">
          <div className="p-3">
            <div className="relative">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-muted" size={20} />
              <input ref={searchRef} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onSearchKey} placeholder={t("pos.search")}
                className="h-14 w-full rounded-2xl border border-border bg-surface pl-12 pr-4 text-lg outline-none focus:border-brand" />
            </div>
          </div>
          <div className="scroll-thin grid flex-1 auto-rows-[132px] grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-3 overflow-y-auto p-3 pt-0 content-start">
            {switching ? <ItemGridSkeleton count={Math.min(12, Math.max(visible.length, 6))} /> : visible.map((i, n) => <ItemTile key={i.id} hint={slotKey(n) || (n < 20 ? `⇧${slotKey(n - 10)}` : "")} item={i} ur={ur} soldOut={soldOutText} onPick={pick} />)}
            {!switching && !visible.length && <p className="col-span-full mt-16 text-center text-muted">{t("pos.nothing")}</p>}
          </div>
        </main>

        <CartPanel
          menu={menu}
          me={{ ...me, can: { ...me.can, discount: me.can.discount && online } }}
          onPay={startPay}
          onDiscount={() => setDiscounting(true)}
          onHold={hold}
          onPickItem={pick}
          onEdited={(m) => { setToast(m); setTimeout(() => setToast(""), 4000); }}
        />
      </div>

      {sheet && (
        <ModifierSheet item={sheet} onClose={() => setSheet(null)}
          onAdd={(mods, qty) => { cart.add({ itemId: sheet.id, name: sheet.name, basePrice: sheet.price, quantity: qty, modifiers: mods }); setSheet(null); }} />
      )}
      {paying && <PayDialog menu={menu} me={me} offline={offline} online={online} onClose={() => setPaying(false)} onFinished={() => { setPaying(false); if (canReachServer()) router.refresh(); /* offline: a refresh would fail and reload the page */ }} />}
      {discounting && <DiscountDialog subtotal={subtotal} me={me} current={cart.discount} onClose={() => setDiscounting(false)} onApply={(d) => { cart.set({ discount: d }); setDiscounting(false); }} />}
      {heldOpen && <HeldDialog menu={menu} canMove={me.can.moveTable} onClose={() => { setHeldOpen(false); void listHeld().then((l) => setHeldCount(l.length)); }} />}
      {toast && <div className="fixed bottom-6 left-1/2 z-[60] -translate-x-1/2 rounded-2xl bg-surface-2 px-6 py-3 text-lg font-semibold shadow-xl">{toast}</div>}
      {help && <HelpDialog onClose={() => setHelp(false)} />}
      {details && <OrderFieldsDialog menu={menu} onClose={() => setDetails(false)} />}
    </div>
  );
}

function RailBtn({ active, onClick, label, icon, hint }: { active: boolean; onClick: () => void; label: string; icon: React.ReactNode; hint: string }) {
  return (
    // all tabs share the height of the screen, so the menu on the left never has to be scrolled
    <button onClick={onClick} className={cn("relative flex max-h-[84px] min-h-[46px] flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[11px] font-semibold transition [&_svg]:h-5 [&_svg]:w-5", active ? "bg-brand text-brand-fg" : "text-muted hover:bg-surface-2")}>
      {hint && <Key k={hint} className="absolute right-0.5 top-0.5" />}
      {icon}<span className="text-center leading-tight">{label}</span>
    </button>
  );
}

const ItemTile = memo(function ItemTile({ item, ur, soldOut, onPick, hint }: { item: PosItem; ur: boolean; soldOut: string; onPick: (item: PosItem) => void; hint: string }) {
  const emoji = item.image?.startsWith("emoji:") ? item.image.slice(6) : null;
  return (
    <button onClick={() => onPick(item)} disabled={!item.available}
      className="relative flex flex-col justify-between overflow-hidden rounded-2xl border border-border bg-surface p-3 text-left transition active:scale-[.97] hover:border-brand">
      {hint && <Key k={hint} className="absolute right-2 top-2" />}
      <span className="text-4xl leading-none">{emoji ?? "🍽️"}</span>
      <span>
        <span dir="auto" className="block text-[15px] font-semibold leading-tight">{ur && item.nameUr ? item.nameUr : item.name}</span>
        <span className="text-sm font-bold text-accent">{formatPKR(item.price)}</span>
        {item.nutrition && <span className="block text-[11px] leading-tight text-muted">{item.nutrition.kcal} kcal · {item.nutrition.protein}g protein</span>}
      </span>
      {!item.available && <span className="absolute inset-0 flex items-center justify-center bg-black/70 text-lg font-black tracking-wide text-danger">{soldOut}</span>}
    </button>
  );
});

function ShiftTimer({ since }: { since: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  const m = Math.max(0, Math.floor((now - new Date(since).getTime()) / 60000));
  return <span suppressHydrationWarning className="flex items-center gap-1 text-sm text-muted"><Clock size={16} />{Math.floor(m / 60)}h {String(m % 60).padStart(2, "0")}m</span>;
}

function subscribeOnline(cb: () => void) {
  window.addEventListener("online", cb); window.addEventListener("offline", cb);
  return () => { window.removeEventListener("online", cb); window.removeEventListener("offline", cb); };
}
function useOnline() {
  return useSyncExternalStore(subscribeOnline, canReachServer, () => true);
}
