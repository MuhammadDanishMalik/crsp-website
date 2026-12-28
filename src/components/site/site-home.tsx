"use client";
import { Poppins } from "next/font/google";
import { CategoryIcon } from "@/components/pos/icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { Clock, Flame, LocateFixed, Star, MapPin, Minus, Phone, Plus, ShoppingBag, X } from "lucide-react";
import { SHOP_PHONE } from "@/lib/domain/contact";
import { dealImage, imageOf } from "@/lib/domain/menu-images";
import { Logo } from "@/components/brand/logo";
import { formatPKR } from "@/lib/domain/money";
import { computeTotals, lineTotal } from "@/lib/domain/pricing";
import { deliveryChargeFor } from "@/lib/domain/delivery";
import { markNoDiscount } from "@/lib/domain/discount-scope";
import { openingOfferBps, OPENING_OFFER } from "@/lib/domain/opening-offer";
import { placeWebsiteOrder } from "@/lib/actions/orders";
import { trackWebsiteOrder, uploadPaymentProof, type TrackedOrder } from "@/lib/actions/website-payment";
import { PAY_ACCOUNTS, type PayAccount } from "@/lib/domain/pay-accounts";
import { lookupWebsitePhone } from "@/lib/actions/website-lookup";
import { MAX_RADIUS_KM, distanceKm, quoteDelivery } from "@/lib/domain/delivery-zone";
import type { PublicMenu, PosItem } from "@/lib/queries/menu";
import { SOCIALS, type SocialKey, type SocialLinks } from "@/lib/domain/social";
import { WhatsAppIcon } from "@/components/brand/whatsapp-icon";

const PHONE = SHOP_PHONE;
const display = Poppins({ subsets: ["latin"], weight: ["700", "800"], display: "swap" });
const RATE_URL = "https://www.google.com/search?kgmid=/g/11nw2dlqx_&hl=en-PK&q=CRSP&shem=epsd1,esd2e,ltae,rimspwouoe,sdpie&shndl=30&source=sh/x/loc/osrp/m5/1&kgs=b0f0058efcc035ea&utm_source=epsd1,esd2e,ltae,rimspwouoe,sdpie,sh/x/loc/osrp/m5/1&zx=1793112095256#lrd=0x39271980f6068057:0x776594746f9f7093,3,,,,";

type Line = { key: string; itemId: string; name: string; price: number; qty: number; mods: { id: string; name: string; priceDelta: number }[] };

export function SiteHome({ menu, orders, delivery, popular }: { popular: string[]; menu: PublicMenu; orders: { open: boolean; message: string; hours: string; social: SocialLinks }; delivery: { lat: number; lng: number; extraPerKm: number } }) {
  const closed = !orders.open;
  const [cat, setCat] = useState<string>("all");
  const [lines, setLines] = useState<Line[]>([]);
  const [pick, setPick] = useState<PosItem | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [checkout, setCheckout] = useState(false);
  const [done, setDone] = useState<null | { orderNo: string; total: number; id?: string; paidWith?: string }>(null);

  useEffect(() => { try { const raw = localStorage.getItem("crsp.site.cart"); if (raw) setLines(JSON.parse(raw)); } catch { /* private mode */ } }, []);
  useEffect(() => { try { localStorage.setItem("crsp.site.cart", JSON.stringify(lines)); } catch { /* private mode */ } }, [lines]);

  const catName = useMemo(() => { const c = new Map(menu.categories.map((x) => [x.id, x.name])); const i = new Map(menu.items.map((x) => [x.id, c.get(x.categoryId)])); return (id: string) => i.get(id); }, [menu]);
  const totals = useMemo(() => {
    const cl = lines.map((l) => ({ key: l.key, itemId: l.itemId, name: l.name, basePrice: l.price, quantity: l.qty, modifiers: l.mods }));
    const bps = openingOfferBps();
    return computeTotals({ lines: markNoDiscount(cl, catName), discount: bps ? { kind: "percent", value: bps } : null, orderType: "delivery", taxRules: [], deliveryCharge: deliveryChargeFor("delivery", cl.reduce((a, l) => a + lineTotal(l), 0)) });
  }, [lines, catName]);
  const count = lines.reduce((a, l) => a + l.qty, 0);

  const add = (item: PosItem, mods: Line["mods"], qty = 1) => setLines((ls) => {
    const sig = `${item.id}|${mods.map((m) => m.id).sort().join(",")}`;
    const hit = ls.find((l) => l.key === sig);
    if (hit) return ls.map((l) => (l.key === sig ? { ...l, qty: Math.min(20, l.qty + qty) } : l));
    return [...ls, { key: sig, itemId: item.id, name: item.name, price: item.price, qty, mods }];
  });
  const change = (key: string, d: number) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, qty: l.qty + d } : l)).filter((l) => l.qty > 0));

  const qtyOf = (i: PosItem) => lines.find((l) => l.key === `${i.id}|`)?.qty ?? 0;
  const visibleCats = menu.categories.filter((c) => menu.items.some((i) => i.categoryId === c.id && i.available));
  const sections = visibleCats.filter((c) => cat === "all" || c.id === cat);
  const deals = menu.items.filter((i) => catName(i.id) === "Deals" && i.available);

  return (
    <div className="min-h-screen bg-[#fbf5ea] text-zinc-900 antialiased">
      {/* Thin info strip: scrolls away, so the sticky bar below stays 64 px (the menu tabs stick under it). */}
      <div className="bg-zinc-900 text-[13px] text-zinc-200">
        <div className="mx-auto flex h-9 max-w-6xl items-center justify-center gap-3 px-4 sm:justify-between">
          <p className="flex items-center gap-2 font-semibold">
            <span className={`h-2 w-2 rounded-full ${closed ? "bg-zinc-500" : "bg-emerald-400"}`} aria-hidden />
            {closed ? "Not taking online orders right now" : "Taking orders now"}<span className="hidden text-zinc-400 sm:inline">· Open {orders.hours}</span>
          </p>
          <p className="hidden items-center gap-4 sm:flex">
            <span className="text-[#ffc72c]">Free delivery over Rs 1,000</span>
            <a href={mapsLink(delivery)} target="_blank" rel="noreferrer" className="flex items-center gap-1 hover:text-white"><MapPin size={14} />Watta Khail Chowk, Mianwali</a>
          </p>
        </div>
      </div>
      <header className="sticky top-0 z-30 border-b border-zinc-200 bg-white shadow-[0_6px_20px_-18px_rgba(0,0,0,.6)]">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4">
          <a href="#" aria-label="CRSP home" className="shrink-0 transition-transform hover:-rotate-3"><Logo height={38} priority /></a>
          <nav aria-label="Sections" className={`${display.className} hidden items-center gap-1 text-[15px] font-bold text-zinc-700 lg:flex`}>
            {[["#menu", "Menu"], ["#deals", "Deals"], ["#visit", "Find us"]].map(([href, label]) => (
              <a key={href} href={href} className="rounded-full px-4 py-2 hover:bg-[#fff1ec] hover:text-[#d62828]">{label}</a>
            ))}
          </nav>
          <div className="flex items-center gap-2">
            <a href={`tel:${PHONE.replace(/\s/g, "")}`} aria-label={`Call ${PHONE}`} className="flex h-11 items-center gap-2 rounded-full px-3 text-sm font-bold text-zinc-800 hover:bg-zinc-100">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#fff1ec] text-[#d62828]"><Phone size={16} /></span><span className="hidden md:inline">{PHONE}</span>
            </a>
            <a href={RATE_URL} target="_blank" rel="noreferrer" aria-label="Rate us on Google" className="hidden h-11 items-center gap-1.5 rounded-full px-3 text-sm font-bold text-zinc-800 hover:bg-zinc-100 sm:flex"><Star size={18} className="text-amber-500" fill="currentColor" />Rate us</a>
            {!closed && <button onClick={() => setCartOpen(true)} className="relative flex h-11 items-center gap-2 rounded-full bg-[#d62828] pl-4 pr-5 text-sm font-bold text-white hover:bg-[#b81f1f] active:scale-95">
              <ShoppingBag size={18} /><span className="hidden sm:inline">Basket</span>
              {count > 0 && <span className="absolute -right-1 -top-1 flex h-6 min-w-6 items-center justify-center rounded-full bg-[#ffc72c] px-1.5 text-xs font-black text-zinc-900 ring-2 ring-white">{count}</span>}
            </button>}
          </div>
        </div>
      </header>

      <Hero items={menu.items} closed={closed} onAdd={(i) => (i.groups.length ? setPick(i) : add(i, []))} />
      <MenuStrip cats={visibleCats} onPick={(id) => { setCat(id); document.getElementById("menu")?.scrollIntoView({ behavior: "smooth" }); }} />
      {closed && <div className="px-4 text-center"><ClosedNotice message={orders.message} /></div>}
      <div className="px-4">
          {!closed && openingOfferBps() > 0 && (
            <div className="mx-auto mt-8 max-w-xl drop-shadow-[0_2px_10px_rgba(0,0,0,.14)]">
              <div className="ticket flex items-stretch">
                <div className="flex w-[7.5rem] shrink-0 items-center justify-center p-2 sm:w-44">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/site/offer.png" alt="" width={176} height={176} className="h-28 w-28 object-contain sm:h-36 sm:w-36" />
                </div>
                <div className="flex-1 border-l-2 border-dashed border-red-200 p-4 text-left sm:p-5">
                  <p className="text-[11px] font-black uppercase tracking-widest text-zinc-400">Today only</p>
                  <p className="text-2xl font-black leading-tight text-[#d62828] sm:text-3xl">{OPENING_OFFER.bps / 100}% off</p>
                  <p className="mt-1 text-sm font-semibold">On your whole order <span className="font-normal text-zinc-500">(cold drinks excluded)</span></p>
                  <Countdown />
                </div>
              </div>
            </div>
          )}
      </div>
      <OfferGrid items={menu.items} popular={popular} hours={orders.hours} closed={closed} onAdd={(i) => (i.groups.length ? setPick(i) : add(i, []))} />

      {deals.length > 0 && (
        <section id="deals" className="mx-auto max-w-6xl scroll-mt-20 px-4 pt-10">
          <h2 className={`${display.className} text-3xl font-extrabold tracking-tight`}>Deals</h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {deals.map((d) => <ItemCard key={d.id} badge={badgeOf(d.id, popular)} closed={closed} item={d} qty={qtyOf(d)} onChange={(n) => change(`${d.id}|`, n)} onAdd={() => (d.groups.length ? setPick(d) : add(d, []))} />)}
          </div>
        </section>
      )}

      <section id="menu" className="mx-auto max-w-6xl px-4 pt-10">
        <div className="sticky top-16 z-20 -mx-4 flex gap-2 overflow-x-auto border-b border-[#efe4d2] bg-[#fbf5ea] px-4 py-3">
          {[{ id: "all", name: "All" }, ...visibleCats].map((c) => (
            <button key={c.id} onClick={() => setCat(c.id)} className={`shrink-0 rounded-full border px-4 py-2 text-sm font-semibold ${cat === c.id ? "border-[#d62828] bg-[#d62828] text-white" : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"}`}>{c.name}</button>
          ))}
        </div>
        {sections.filter((c) => c.name !== "Deals" || cat !== "all").map((c) => (
          <div key={c.id} className="pt-8">
            <h2 className={`${display.className} text-3xl font-extrabold tracking-tight`}>{c.name}</h2>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {menu.items.filter((i) => i.categoryId === c.id).map((i) => <ItemCard key={i.id} badge={badgeOf(i.id, popular)} closed={closed} item={i} qty={qtyOf(i)} onChange={(n) => change(`${i.id}|`, n)} onAdd={() => (i.groups.length ? setPick(i) : add(i, []))} />)}
            </div>
          </div>
        ))}
      </section>

      <Promos items={menu.items} onAddWith={(i, mods) => { add(i, mods); setCartOpen(true); }} closed={closed} onAdd={(i) => (i.groups.length ? setPick(i) : add(i, []))} />

      <SiteFooter links={orders.social} hours={orders.hours} shop={delivery} closed={closed} onOrder={() => { setCat("all"); document.getElementById("menu")?.scrollIntoView({ behavior: "smooth" }); }} />

      {pick && <PickModal item={pick} onClose={() => setPick(null)} onAdd={(mods, qty) => { add(pick, mods, qty); setPick(null); setCartOpen(true); }} />}
      {cartOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/40" onMouseDown={(e) => e.target === e.currentTarget && setCartOpen(false)}>
          <aside className="flex h-full w-full max-w-md flex-col bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-zinc-200 p-4"><h2 className="text-xl font-black">My basket</h2><button onClick={() => setCartOpen(false)} aria-label="Close" className="rounded-full p-2 hover:bg-zinc-100"><X /></button></div>
            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              {!lines.length && <p className="py-16 text-center text-zinc-500">Your basket is empty</p>}
              {lines.map((l) => (
                <div key={l.key} className="flex items-center justify-between gap-3 rounded-xl border border-zinc-200 p-3">
                  <div className="min-w-0"><p className="font-bold">{l.name}</p>{l.mods.length > 0 && <p className="text-xs text-zinc-500">{l.mods.map((m) => m.name).join(", ")}</p>}<p className="text-sm font-semibold text-[#d62828]">{formatPKR((l.price + l.mods.reduce((a, m) => a + m.priceDelta, 0)) * l.qty)}</p></div>
                  <div className="flex items-center gap-2"><button onClick={() => change(l.key, -1)} className="flex h-9 w-9 items-center justify-center rounded-full border border-zinc-300"><Minus size={16} /></button><span className="w-5 text-center font-bold">{l.qty}</span><button onClick={() => change(l.key, 1)} className="flex h-9 w-9 items-center justify-center rounded-full border border-zinc-300"><Plus size={16} /></button></div>
                </div>
              ))}
            </div>
            {lines.length > 0 && (
              <div className="space-y-1 border-t border-zinc-200 p-4 text-sm">
                <div className="flex justify-between"><span>Subtotal</span><span>{formatPKR(totals.subtotal)}</span></div>
                {totals.discountTotal > 0 && <div className="flex justify-between text-emerald-700"><span>{OPENING_OFFER.label}</span><span>− {formatPKR(totals.discountTotal)}</span></div>}
                {totals.deliveryCharge > 0 && <div className="flex justify-between"><span>Delivery</span><span>{formatPKR(totals.deliveryCharge)}</span></div>}
                <div className="flex justify-between text-lg font-black"><span>Total (cash on delivery)</span><span>{formatPKR(totals.total)}</span></div>
                <button onClick={() => { setCartOpen(false); setCheckout(true); }} className="btn-shine mt-3 h-12 w-full rounded-full bg-[#d62828] font-bold text-white active:scale-[.99]">Checkout</button>
              </div>
            )}
          </aside>
        </div>
      )}
      {checkout && <Checkout lines={lines} total={totals.total} deliveryCharge={totals.deliveryCharge} shop={delivery} onClose={() => setCheckout(false)} onDone={(o) => { setCheckout(false); setLines([]); setDone(o); }} />}
      {!done && <PendingOrderBar />}
      {done && (
        <Overlay onClose={() => setDone(null)}>
          <div className="p-8 text-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/site/thankyou.png" alt="Thank you" width={420} height={358} className="mx-auto h-auto w-full max-w-sm object-contain" />
            <h2 className="mt-4 text-2xl font-black">Order #{done.orderNo} received!</h2>
            <p className="mt-2 text-zinc-600">Our kitchen will confirm your order shortly and call or WhatsApp you. Please keep your phone nearby.</p>
            {done.paidWith && done.id
              ? <div className="mt-4"><p className="text-lg font-bold">{formatPKR(done.total)} paid by {done.paidWith}</p><PaymentStatus id={done.id} /></div>
              : <p className="mt-4 text-lg font-bold">Pay {formatPKR(done.total)} cash on delivery</p>}
            <a href={RATE_URL} target="_blank" rel="noreferrer" className="btn-shine mt-5 flex h-12 w-full items-center justify-center gap-2 rounded-full border border-amber-300 bg-amber-50 font-bold text-amber-800"><Star size={18} fill="currentColor" />Rate us on Google</a>
            <button onClick={() => setDone(null)} className="mt-3 h-12 w-full rounded-full bg-zinc-900 font-bold text-white">Done</button>
          </div>
        </Overlay>
      )}
    </div>
  );
}

/* eslint-disable @next/next/no-img-element */
type Choice = { key: string; label: string; price: number; add: () => void };
type Offer = { id: string; title: string; line: string; photos: { src: string; alt: string }[]; choices: Choice[] };

/** One dish with its sizes: large photo beside the name, price and "Add to basket". */
function OfferCard({ offer, flip, closed }: { offer: Offer; flip: boolean; closed: boolean }) {
  const [choice, setChoice] = useState(0);
  const [photo, setPhoto] = useState(0);
  const [added, setAdded] = useState(false);
  useEffect(() => { if (!added) return; const t = setTimeout(() => setAdded(false), 1600); return () => clearTimeout(t); }, [added]);
  const c = offer.choices[Math.min(choice, offer.choices.length - 1)];
  if (!c) return null;
  return (
    <section aria-labelledby={offer.id} className="grid overflow-hidden rounded-3xl bg-[#fbf6f0] md:grid-cols-2">
      <div className={`relative h-64 md:h-[400px] ${flip ? "md:order-2" : ""}`}>
        <img src={offer.photos[photo].src} alt={offer.photos[photo].alt} loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
        {offer.photos.length > 1 && (
          <div className="absolute bottom-3 left-3 flex gap-2">
            {offer.photos.map((ph, n) => (
              <button key={ph.src} onClick={() => setPhoto(n)} aria-label={`Photo ${n + 1}`} aria-pressed={n === photo} className={`h-12 w-12 overflow-hidden rounded-md border-2 ${n === photo ? "border-white" : "border-transparent opacity-70"}`}>
                <img src={ph.src} alt="" loading="lazy" className="h-full w-full object-cover" />
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="flex flex-col justify-center p-6 md:p-12">
        <h2 id={offer.id} className={`${display.className} text-4xl font-extrabold leading-[1.02] tracking-tight text-zinc-900 md:text-5xl`}>{offer.title}</h2>
        <p className="mt-2 text-zinc-600">{offer.line}</p>
        {offer.choices.length > 1 ? (
          <div className="mt-6 inline-flex w-fit overflow-hidden rounded-md border border-zinc-300 bg-white" role="group" aria-label="Choose size">
            {offer.choices.map((x, n) => (
              <button key={x.key} onClick={() => setChoice(n)} aria-pressed={n === choice} className={`h-10 border-l border-zinc-300 px-4 text-sm font-semibold first:border-l-0 ${n === choice ? "bg-zinc-900 text-white" : "text-zinc-700 hover:bg-zinc-100"}`}>{x.label}</button>
            ))}
          </div>
        ) : <p className="mt-6 text-sm font-semibold uppercase tracking-wide text-zinc-500">{c.label}</p>}
        <div className="mt-6 flex flex-wrap items-center gap-6">
          <p className={`${display.className} text-4xl font-extrabold tracking-tight text-zinc-900`}>Rs <span className="tabular-nums">{Math.round(c.price / 100).toLocaleString("en-PK")}</span></p>
          {!closed && <button onClick={() => { c.add(); setAdded(true); }} className="h-12 rounded-full bg-[#ff4d2e] px-7 font-bold text-white shadow-[0_8px_24px_-8px_rgba(255,77,46,.7)] hover:bg-[#ff6347]">{added ? "Added ✓" : "Add to basket"}</button>}
        </div>
      </div>
    </section>
  );
}

function Promos({ items, closed, onAdd, onAddWith }: { items: PosItem[]; closed: boolean; onAdd: (item: PosItem) => void; onAddWith: (item: PosItem, mods: Line["mods"]) => void }) {
  const available = (re: RegExp) => items.filter((i) => re.test(i.name) && i.available);
  const sizes = (re: RegExp): Choice[] => available(re).map((i) => ({ key: i.id, label: /\(([^)]+)\)/.exec(i.name)?.[1] ?? i.name, price: i.price, add: () => onAdd(i) }));
  // Beef Oklahoma: as on the menu (single), or with the menu's "Extra patty" add-on (double)
  const beef = available(/oklahoma/i)[0];
  const patty = beef?.groups.flatMap((g) => g.modifiers).find((m) => /patty/i.test(m.name));
  const beefChoices: Choice[] = !beef ? [] : [
    { key: "single", label: "Single patty", price: beef.price, add: () => onAdd(beef) },
    ...(patty ? [{ key: "double", label: "Double patty", price: beef.price + patty.priceDelta, add: () => onAddWith(beef, [{ id: patty.id, name: patty.name, priceDelta: patty.priceDelta }]) }] : []),
  ];
  const offers: Offer[] = [
    { id: "broast-title", title: "Spicy Injected Broast", line: "Spicy Saudi style, with fries and sauce dip", choices: sizes(/injected broast/i), photos: [{ src: "/site/quarter-broast.jpg", alt: "CRSP quarter spicy injected broast with fries" }] },
    { id: "wings-title", title: "Hot Buffalo Wings", line: "Hot buffalo sauce and chilli flakes", choices: sizes(/buffalo wings/i), photos: [{ src: "/site/hot-buffalo-wings.jpg", alt: "A box of CRSP hot buffalo wings" }] },
    { id: "beef-title", title: "Beef Oklahoma", line: "Smashed beef, melted cheese and onions", choices: beefChoices, photos: [{ src: "/site/beef-oklahoma.jpg", alt: "Double patty Beef Oklahoma smash burger" }] },
    { id: "strips-title", title: "Chicken Strips", line: "Crispy outside, juicy inside", choices: sizes(/chicken strips/i), photos: [
      { src: "/site/chicken-strips-1.jpg", alt: "A crispy chicken strip broken open" }, { src: "/site/chicken-strips-2.jpg", alt: "A chicken strip with creamy sauce" }, { src: "/site/chicken-strips-3.jpg", alt: "Chicken strips with ketchup and mayo" },
    ] },
  ].filter((o) => o.choices.length);
  if (!offers.length) return null;
  return (
    <div className="mx-auto mt-16 grid max-w-6xl gap-4 px-4">
      {offers.map((o, n) => <OfferCard key={o.id} offer={o} flip={n % 2 === 1} closed={closed} />)}
    </div>
  );
}
/* eslint-enable @next/next/no-img-element */

const badgeOf = (id: string, popular: string[]) => (popular[0] === id ? "Best seller" : popular.includes(id) ? "Popular" : null);
const Badge = ({ text, className = "" }: { text: string; className?: string }) => (
  <span className={`inline-flex w-fit items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-black uppercase tracking-wide ${text === "Best seller" ? "bg-amber-400 text-zinc-900" : "bg-[#d62828] text-white"} ${className}`}>
    <Flame size={12} />{text}
  </span>
);

const waLink = () => `https://wa.me/92${PHONE.replace(/\D/g, "").replace(/^0/, "")}`;
const rs = (paisa: number) => Math.round(paisa / 100).toLocaleString("en-PK");

/** Shop photos used across the page, matched to menu items by name. */
const HERO = [
  { match: /injected broast \(quarter\)/i, src: "/site/quarter-broast.jpg", title: "Spicy Injected Broast", line: "Saudi style: the spice goes right into the meat. Crispy outside, juicy inside, with fries and a sauce dip." },
  { match: /buffalo wings/i, src: "/site/hot-buffalo-wings.jpg", title: "Hot Buffalo Wings", line: "Ten crispy wings tossed in hot buffalo sauce and chilli flakes." },
  { match: /oklahoma/i, src: "/site/beef-oklahoma.jpg", title: "Beef Oklahoma Smash", line: "Smashed beef with caramelised onions and melted cheese. Make it a double." },
  { match: /chicken strips/i, src: "/site/chicken-strips-1.jpg", title: "Chicken Strips", line: "Whole strips of chicken, crispy outside and juicy inside." },
];
const photoOf = (i: PosItem) => dealImage(i.name) ?? HERO.find((h) => h.match.test(i.name))?.src ?? null;

/** Red campaign banner: big title on the left, the dish in a round frame with an "Only Rs" sticker on the right. */
function Hero({ items, closed, onAdd }: { items: PosItem[]; closed: boolean; onAdd: (item: PosItem) => void }) {
  const shots = HERO.map((h) => ({ ...h, item: items.find((i) => h.match.test(i.name) && i.available) })).filter((s) => s.item);
  const [at, setAt] = useState(0);
  useEffect(() => {
    if (shots.length < 2 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setTimeout(() => setAt((n) => (n + 1) % shots.length), 6000);
    return () => clearTimeout(t);
  }, [at, shots.length]);
  const shot = shots[at % Math.max(1, shots.length)];
  if (!shot) return null;
  return (
    <section aria-label="Today at CRSP" className="relative isolate overflow-hidden bg-gradient-to-br from-[#ef3b2d] via-[#e0261c] to-[#b9140e] text-white">
      <span aria-hidden className="absolute -left-24 -top-24 -z-10 h-72 w-72 rounded-full border-[40px] border-white/[0.07]" />
      <span aria-hidden className="absolute -bottom-32 right-1/3 -z-10 h-80 w-80 rounded-full bg-white/[0.05]" />
      <span aria-hidden className="absolute -right-20 top-10 -z-10 h-96 w-96 rounded-full bg-black/[0.06]" />
      <div className="mx-auto grid max-w-6xl items-center gap-8 px-4 pb-20 pt-10 md:grid-cols-2 md:pb-24 md:pt-14">
        <div className="order-2 md:order-1">
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-white/80">CRSP · Watta Khail Chowk, Mianwali</p>
          <h1 key={shot.title} className={`${display.className} mt-3 text-4xl font-extrabold uppercase leading-[1.05] motion-safe:animate-[fadeUp_.5s_ease-out] md:text-6xl`}>{shot.title}</h1>
          <p className="mt-4 max-w-md text-white/85">{shot.line}</p>
          <div className="mt-7 flex flex-wrap gap-3">
            {!closed && <button onClick={() => onAdd(shot.item!)} className="h-12 rounded-full border-2 border-white px-8 font-bold uppercase tracking-wide hover:bg-white hover:text-[#d62828]">Order now</button>}
            <a href="#menu" className="inline-flex h-12 items-center rounded-full bg-white/15 px-6 font-semibold hover:bg-white/25">Full menu</a>
          </div>
          <div className="mt-8 flex gap-2">
            {shots.map((s, n) => <button key={s.src} onClick={() => setAt(n)} aria-label={`Show ${s.title}`} className={`h-2 rounded-full transition-all ${n === at ? "w-7 bg-white" : "w-2 bg-white/45"}`} />)}
          </div>
        </div>
        <div className="relative order-1 mx-auto aspect-square w-64 sm:w-80 md:order-2 md:w-[26rem]">
          {shots.map((s, n) => (
            <img key={s.src} src={s.src} alt={s.title} loading={n === 0 ? "eager" : "lazy"}
              className={`absolute inset-0 h-full w-full rounded-full object-cover shadow-[0_30px_60px_-20px_rgba(0,0,0,.55)] ring-[10px] ring-white/15 transition-all duration-700 ${n === at ? "scale-100 opacity-100" : "scale-90 opacity-0"}`} />
          ))}
          <div className={`${display.className} absolute -right-2 top-2 flex h-24 w-24 flex-col items-center justify-center rounded-full bg-white text-[#d62828] shadow-xl sm:h-28 sm:w-28 md:-right-4 md:top-6`}>
            <span className="text-xs font-bold">Only</span>
            <span className="text-2xl font-extrabold leading-none sm:text-3xl">{rs(shot.item!.price)}</span>
            <span className="text-xs font-bold">Rs</span>
          </div>
        </div>
      </div>
      <TornEdge color="#fbf5ea" />
    </section>
  );
}

/** A photo that failed once (e.g. during a site restart) is asked for again instead of leaving an empty box. */
const retryImg = (e: React.SyntheticEvent<HTMLImageElement>) => {
  const im = e.currentTarget;
  if (im.dataset.retried) return;
  im.dataset.retried = "1";
  setTimeout(() => { im.src = `${im.src.split("?")[0]}?r=${Date.now()}`; }, 800);
};

/** Moving red check strip from the opening screen: gives the page its rhythm (CSS transform only, see globals.css). */
function CheckerStrip({ reverse = false, className = "" }: { reverse?: boolean; className?: string }) {
  return <div aria-hidden className={`relative h-4 overflow-hidden ${className}`}><div className={`crsp-checker ${reverse ? "crsp-checker-rev" : ""}`} /></div>;
}

/** Torn-paper edge where two colours meet: the next section's paper bites into this one (one small SVG, no image). */
const TORN = "M0 40 L0 20 L13 16 L22 12 L29 11 L31 16 L33 11 L39 14 L47 15 L59 14 L65 18 L73 14 L87 11 L99 10 L106 6 L119 6 L131 6 L144 8 L156 8 L170 6 L177 6 L184 6 L186 14 L188 6 L198 7 L207 9 L219 8 L234 8 L241 10 L257 13 L267 15 L269 22 L271 15 L274 11 L276 19 L278 11 L282 9 L296 6 L308 10 L322 8 L332 11 L340 8 L348 8 L357 6 L366 7 L379 7 L392 6 L406 10 L416 9 L418 16 L420 9 L422 6 L430 6 L432 11 L434 6 L437 6 L444 10 L451 7 L461 6 L477 6 L484 6 L492 9 L498 14 L506 14 L508 21 L510 14 L522 18 L530 17 L544 17 L553 14 L569 18 L583 20 L595 19 L597 24 L599 19 L603 16 L619 16 L635 20 L643 17 L651 19 L665 18 L679 14 L694 17 L705 14 L715 17 L725 16 L738 13 L745 17 L753 20 L765 18 L773 14 L785 14 L795 18 L804 15 L812 16 L822 12 L832 12 L847 11 L858 11 L864 11 L870 14 L881 16 L890 16 L904 12 L912 10 L923 11 L939 10 L950 10 L960 11 L976 13 L991 10 L1006 14 L1014 13 L1016 19 L1018 13 L1020 15 L1035 11 L1048 8 L1064 6 L1074 6 L1088 6 L1099 6 L1108 8 L1110 15 L1112 8 L1119 6 L1131 6 L1133 15 L1135 6 L1145 11 L1147 17 L1149 11 L1151 14 L1158 13 L1173 10 L1188 11 L1195 7 L1200 7 L1200 40Z";
function TornEdge({ color, side = "bottom", className = "" }: { color: string; side?: "top" | "bottom"; className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 1200 40" preserveAspectRatio="none"
      className={`pointer-events-none absolute inset-x-0 z-[1] block h-5 w-full sm:h-7 ${side === "top" ? "-top-px rotate-180" : "-bottom-px"} ${className}`}>
      <path d={TORN} fill={color} />
    </svg>
  );
}

/** Plain category buttons (icon + name) in one row: tap one to jump to it in the menu. */
function MenuStrip({ cats, onPick }: { cats: { id: string; name: string; icon: string | null }[]; onPick: (id: string) => void }) {
  if (!cats.length) return null;
  return (
    <nav aria-label="Menu categories" className="bg-[#fbf5ea]">
      <div className="mx-auto max-w-6xl px-4 py-4">
        <p className="mb-2 text-sm font-semibold text-zinc-500 md:text-center">Choose a category</p>
        <div className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none] md:flex-wrap md:justify-center [&::-webkit-scrollbar]:hidden">
          {cats.map((c) => (
            <button key={c.id} onClick={() => onPick(c.id)} className="flex h-11 shrink-0 items-center gap-2 rounded-full border border-zinc-300 bg-white px-4 text-[15px] font-semibold text-zinc-800 hover:border-[#d62828] hover:bg-red-50 hover:text-[#d62828]">
              <CategoryIcon name={c.icon} className="h-5 w-5 text-[#d62828]" />{c.name}
            </button>
          ))}
        </div>
      </div>
      <CheckerStrip />
    </nav>
  );
}

/** Offer cards on a cream background: three of what sells most, then the shop and delivery. */
function OfferGrid({ items, popular, hours, closed, onAdd }: { items: PosItem[]; popular: string[]; hours: string; closed: boolean; onAdd: (item: PosItem) => void }) {
  const ranked = popular.map((id) => items.find((i) => i.id === id)).filter((i): i is PosItem => !!i && i.available && !!photoOf(i));
  const list = [...ranked.filter((i) => dealImage(i.name)), ...ranked.filter((i) => !dealImage(i.name))];
  for (const i of items) { if (list.length >= 3) break; if (i.available && photoOf(i) && !list.some((x) => photoOf(x) === photoOf(i))) list.push(i); }
  const title = `${display.className} text-xl font-extrabold uppercase leading-tight`;
  return (
    <section aria-label="Popular right now" className="relative mt-8 bg-white py-14">
      <TornEdge color="#fbf5ea" side="top" />
      <TornEdge color="#fbf5ea" />
      <div className="mx-auto grid max-w-6xl gap-5 px-4">
        <div className="grid gap-5 md:grid-cols-3">
          {list.slice(0, 3).map((i, n) => {
            const red = n === 1;
            const deal = !!dealImage(i.name);
            return (
              <article key={i.id} className={`relative flex min-h-[170px] items-center gap-3 overflow-hidden rounded-2xl p-5 shadow-[0_12px_30px_-18px_rgba(0,0,0,.35)] transition motion-safe:hover:-translate-y-1 ${red ? "bg-[#e0261c] text-white" : "bg-white text-zinc-900"}`}>
                <div className="relative z-10 min-w-0 flex-1">
                  <p className={`text-[11px] font-bold uppercase tracking-wider ${red ? "text-white/80" : "text-[#d62828]"}`}>{popular[0] === i.id ? "Best seller" : "Popular"}</p>
                  <h3 className={`${title} mt-1`}>{i.name.replace(/\s*\((.*)\)$/, " · $1")}</h3>
                  <p className={`${display.className} mt-3 text-2xl font-extrabold ${red ? "text-white" : "text-[#d62828]"}`}>Rs {rs(i.price)}</p>
                  {!closed && <button onClick={() => onAdd(i)} className={`mt-3 h-9 rounded-full px-5 text-xs font-bold uppercase tracking-wide ${red ? "bg-white text-[#d62828]" : "bg-[#d62828] text-white"}`}>Add to basket</button>}
                </div>
                <img src={photoOf(i)!} alt={i.name} onError={retryImg} className={`h-32 w-32 shrink-0 rounded-full bg-[#fbf5ea] shadow-lg ring-4 ${red ? "ring-white/30" : "ring-[#fbf3e8]"} ${deal ? "object-cover object-[50%_72%]" : "object-cover"}`} />
              </article>
            );
          })}
        </div>
        <div className="grid gap-5 md:grid-cols-2">
          <article className="flex min-h-[170px] items-center gap-4 overflow-hidden rounded-2xl bg-white p-6 shadow-[0_12px_30px_-18px_rgba(0,0,0,.35)]">
            <div className="min-w-0 flex-1">
              <h3 className={title}>Fried fresh<br />to order</h3>
              <p className="mt-2 text-sm text-zinc-600">Nothing waits under a lamp. Your order goes into the fryer when you place it.</p>
              <a href="#menu" className="mt-4 inline-flex h-9 items-center rounded-full bg-[#d62828] px-5 text-xs font-bold uppercase tracking-wide text-white">See the menu</a>
            </div>
            <img src="/site/chicken-strips-1.jpg" alt="A chicken strip broken open" onError={retryImg} className="h-36 w-36 shrink-0 rounded-full bg-[#fbf5ea] object-cover ring-4 ring-[#fbf3e8]" />
          </article>
          <article className="flex min-h-[170px] items-center gap-4 overflow-hidden rounded-2xl bg-white p-6 shadow-[0_12px_30px_-18px_rgba(0,0,0,.35)]">
            <div className="min-w-0 flex-1">
              <h3 className={title}>Free delivery<br />over Rs 1,000</h3>
              <p className="mt-2 text-sm text-zinc-600">Within 5 km of Watta Khail Chowk. Cash on delivery. Open {hours}.</p>
              <a href={waLink()} target="_blank" rel="noreferrer" className="mt-4 inline-flex h-9 items-center gap-2 rounded-full bg-[#25d366] px-5 text-xs font-bold uppercase tracking-wide text-white"><WhatsAppIcon size={16} />Ask on WhatsApp</a>
            </div>
            <span className="flex h-36 w-36 shrink-0 items-center justify-center rounded-full bg-[#fff1ec] text-[#d62828]"><MapPin size={56} /></span>
          </article>
        </div>
      </div>
    </section>
  );
}

const mapsLink = (shop: { lat: number; lng: number }) => `https://www.google.com/maps?q=${shop.lat},${shop.lng}`;

/** Footer: a playful order card on top, then visit / order / contact columns and a thin bottom line. */
function SiteFooter({ links, hours, shop, closed, onOrder }: { links: SocialLinks; hours: string; shop: { lat: number; lng: number }; closed: boolean; onOrder: () => void }) {
  const head = "text-xs font-bold uppercase tracking-[.18em] text-[#ffc72c]";
  const link = "block py-1 text-zinc-300 hover:text-white";
  const round = "flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white hover:bg-[#d62828]";
  return (
    <footer className="mt-20">
      {/* Order card that sits half over the dark footer */}
      <div className="relative z-10 mx-auto max-w-6xl px-4">
        <div className="relative overflow-hidden rounded-[28px] bg-[#ffc72c] px-6 py-8 md:px-10 md:py-10">
          <span aria-hidden className="absolute -right-10 -top-16 h-56 w-56 rounded-full bg-white/25" />
          <span aria-hidden className="absolute -bottom-20 right-40 h-40 w-40 rounded-full bg-[#ffb000]/40" />
          <div className="relative grid items-center gap-6 md:grid-cols-[1fr_auto]">
            <div>
              <p className={`${display.className} text-sm font-extrabold uppercase tracking-wider text-[#b81f1f]`}>Hungry?</p>
              <h2 className={`${display.className} mt-1 text-3xl font-extrabold leading-[1.05] text-zinc-900 md:text-[44px]`}>Order now, hot at your door.</h2>
              <p className="mt-2 max-w-md text-[15px] font-medium text-zinc-800">Order here and pay cash on delivery. Free delivery over Rs 1,000. Or message us on WhatsApp.</p>
              <div className="mt-5 flex flex-wrap gap-3">
                {!closed && <button onClick={onOrder} className="inline-flex h-12 items-center gap-2 rounded-full bg-[#d62828] px-6 font-bold text-white hover:bg-[#b81f1f]"><ShoppingBag size={18} />Order now</button>}
                <a href={waLink()} target="_blank" rel="noreferrer" className="inline-flex h-12 items-center gap-2 rounded-full bg-zinc-900 px-6 font-bold text-white hover:bg-black"><WhatsAppIcon size={20} />WhatsApp</a>
                <a href={`tel:${PHONE.replace(/\s/g, "")}`} className="inline-flex h-12 items-center gap-2 rounded-full border-2 border-zinc-900 px-6 font-bold text-zinc-900 hover:bg-zinc-900 hover:text-white"><Phone size={18} />{PHONE}</a>
              </div>
            </div>
            <div aria-hidden className="relative mx-auto hidden h-52 w-64 md:block">
              <img src="/site/quarter-broast.jpg" alt="" className="absolute left-0 top-0 h-44 w-44 -rotate-6 rounded-full object-cover ring-[6px] ring-white" />
              <img src="/site/hot-buffalo-wings.jpg" alt="" className="absolute bottom-0 right-0 h-32 w-32 rotate-6 rounded-full object-cover ring-[6px] ring-white" />
            </div>
          </div>
        </div>
      </div>

      <div className="relative -mt-20 bg-[#18181b] pt-28 text-sm">
        <TornEdge color="#fbf5ea" side="top" />
        <div className="mx-auto grid max-w-6xl gap-10 px-4 pb-10 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr]">
          <div>
            <span className="inline-block rounded-2xl bg-white px-3 py-2"><Logo height={34} /></span>
            <p className="mt-4 max-w-xs leading-relaxed text-zinc-300">Saudi style injected broast, smash burgers, wraps and wings. Fried fresh in Mianwali.</p>
            <div className="mt-5 flex flex-wrap gap-2">
              <a href={waLink()} target="_blank" rel="noreferrer" aria-label="WhatsApp" className={round}><WhatsAppIcon size={18} /></a>
              {SOCIALS.filter((n) => links[n.key]).map((n) => (
                <a key={n.key} href={links[n.key]} target="_blank" rel="noreferrer" aria-label={n.name} className={round}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{SOCIAL_ICON[n.key]}</svg>
                </a>
              ))}
            </div>
          </div>
          <div id="visit" className="scroll-mt-24">
            <p className={head}>Visit us</p>
            <p className="mt-4 flex gap-2 text-zinc-200"><MapPin size={16} className="mt-0.5 shrink-0 text-[#ffc72c]" />Watta Khail Chowk,<br />Mianwali</p>
            <p className="mt-3 flex gap-2 text-zinc-200"><Clock size={16} className="mt-0.5 shrink-0 text-[#ffc72c]" />{hours}</p>
            <a href={mapsLink(shop)} target="_blank" rel="noreferrer" className="mt-3 inline-block font-bold text-white underline decoration-[#ffc72c] decoration-2 underline-offset-4">Get directions</a>
          </div>
          <div>
            <p className={head}>Order</p>
            <div className="mt-3">
              <a href="#menu" className={link}>Full menu</a>
              <a href="#deals" className={link}>Deals</a>
              <span className="block py-1 text-zinc-300">Free delivery over Rs 1,000</span>
            </div>
          </div>
          <div>
            <p className={head}>Contact</p>
            <div className="mt-3">
              <a href={`tel:${PHONE.replace(/\s/g, "")}`} className={link}>Call {PHONE}</a>
              <a href={waLink()} target="_blank" rel="noreferrer" className={link}>WhatsApp us</a>
              <a href={RATE_URL} target="_blank" rel="noreferrer" className={`${link} flex items-center gap-1.5`}><Star size={14} className="text-amber-400" fill="currentColor" />Rate us on Google</a>
            </div>
          </div>
        </div>
        <CheckerStrip reverse />
        <div className="border-t border-white/10">
          <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-2 px-4 py-5 text-xs text-zinc-500 sm:flex-row">
            <p>© {new Date().getFullYear()} CRSP Watta Khail Chowk. All rights reserved.</p>
            <p>Developed by <a href="https://orixto.com" target="_blank" rel="noreferrer" className="font-semibold text-zinc-300 hover:text-white">Orixto</a><span className="mx-2">·</span><a href="/?portal=1" className="hover:text-zinc-300">Staff login</a></p>
          </div>
        </div>
      </div>
    </footer>
  );
}

const SOCIAL_ICON: Record<SocialKey, React.ReactNode> = {
  instagram: <><rect x="3" y="3" width="18" height="18" rx="5" /><circle cx="12" cy="12" r="4" /><circle cx="17.3" cy="6.7" r="0.6" fill="currentColor" /></>,
  facebook: <path d="M15 3h-2.5A4.5 4.5 0 0 0 8 7.5V10H5.5v3.5H8V21h3.5v-7.5H14l.5-3.5h-3V7.7c0-.8.4-1.2 1.3-1.2H15z" />,
  tiktok: <path d="M14 3v11.5a3.5 3.5 0 1 1-3.5-3.5M14 3c.4 2.8 2.2 4.6 5 5" />,
  youtube: <><rect x="2.5" y="5.5" width="19" height="13" rx="4" /><path d="m10 9 5 3-5 3z" fill="currentColor" /></>,
};


function ClosedNotice({ message }: { message: string }) {
  return (
    <div role="status" className="mx-auto mt-5 max-w-xl rounded-2xl border border-red-200 bg-red-50 p-4 text-left text-sm text-red-900">
      <p className="text-base font-black">Website orders are closed right now</p>
      <p className="mt-1">{message}</p>
    </div>
  );
}


/** "Offer ends in 5 days 4 h 12 m 30 s", ticking every second. */
function Countdown() {
  const end = useMemo(() => new Date(OPENING_OFFER.endsAt).getTime(), []); // end of the last day, Pakistan time
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => { setNow(Date.now()); const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  if (now === null) return <span className="skeleton mt-2 block h-5 w-48 rounded" />;
  if (end <= now) return null;
  const sec = Math.floor((end - now) / 1000);
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60), x = sec % 60;
  return <span className="mt-1 block font-black tabular-nums text-zinc-900">Offer ends in {d > 0 ? `${d} day${d === 1 ? "" : "s"} ` : ""}{h} h {m} m {x} s</span>;
}

function Overlay({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl">{children}</div>
    </div>
  );
}

function ItemCard({ item, qty, closed, onAdd, onChange, badge }: { badge: string | null; item: PosItem; qty: number; closed: boolean; onAdd: () => void; onChange: (d: number) => void }) {
  const img = imageOf(item);
  const isDeal = !!dealImage(item.name);
  const simple = item.groups.length === 0;
  const control = closed ? null : simple && qty > 0 ? (
    <div className="flex items-center gap-1.5">
      <button onClick={() => onChange(-1)} aria-label="Less" className="flex h-9 w-9 items-center justify-center rounded-full border border-zinc-300 active:scale-95"><Minus size={16} /></button>
      <span className="w-6 text-center font-black">{qty}</span>
      <button onClick={() => onChange(1)} aria-label="More" className="flex h-9 w-9 items-center justify-center rounded-full bg-[#d62828] text-white active:scale-95"><Plus size={16} /></button>
    </div>
  ) : (
    <button onClick={onAdd} className="btn-shine h-10 shrink-0 whitespace-nowrap rounded-full bg-[#d62828] px-4 text-sm font-bold text-white active:scale-95">{isDeal ? "Add to basket" : "Add"}</button>
  );
  return isDeal && img ? (
    <div className="relative flex flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm">
      {badge && <Badge text={badge} className="absolute right-3 top-3" />}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={img} alt={item.name} loading="lazy" onError={retryImg} className="aspect-[2/1] w-full bg-white object-contain" />
      <div className="flex items-end justify-between gap-3 p-4 pt-1">
        <div className="min-w-0"><p className="font-bold leading-tight">{item.name}</p>{item.description && <p className="mt-1 line-clamp-2 text-xs text-zinc-500">{item.description}</p>}<p className="mt-1 text-lg font-black text-[#d62828]">{formatPKR(item.price)}</p></div>
        {control}
      </div>
    </div>
  ) : (
    <div className="flex items-center gap-3 rounded-2xl border border-zinc-200 bg-white p-3 shadow-sm">
      {img && (
        img.startsWith("/burgers/")
          // full shop poster (4:5): the whole picture fills its box
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={img} alt="" loading="lazy" onError={retryImg} width={112} height={140} className="h-[140px] w-28 shrink-0 rounded-xl object-cover shadow-sm" />
          // eslint-disable-next-line @next/next/no-img-element
          : <img src={img} alt="" loading="lazy" onError={retryImg} width={96} height={96} className="h-24 w-24 shrink-0 rounded-xl object-contain" />
      )}
      <div className="min-w-0 flex-1">
        {badge && <Badge text={badge} className="mb-1" />}
        <p className="font-bold leading-tight">{item.name}</p>
        {item.description && <p className="mt-1 line-clamp-2 text-xs text-zinc-500">{item.description}</p>}
        <div className="mt-2 flex items-center justify-between gap-2"><p className="font-black text-[#d62828]">{formatPKR(item.price)}</p>{control}</div>
      </div>
    </div>
  );
}

function PickModal({ item, onClose, onAdd }: { item: PosItem; onClose: () => void; onAdd: (mods: Line["mods"], qty: number) => void }) {
  const [chosen, setChosen] = useState<Record<string, string[]>>(() => Object.fromEntries(item.groups.map((g) => [g.id, g.modifiers.filter((m) => m.isDefault).map((m) => m.id)])));
  const [qty, setQty] = useState(1);
  const [err, setErr] = useState("");
  const toggle = (gid: string, mid: string, max: number) => setChosen((c) => {
    const cur = c[gid] ?? [];
    if (cur.includes(mid)) return { ...c, [gid]: cur.filter((x) => x !== mid) };
    return { ...c, [gid]: max === 1 ? [mid] : cur.length >= max ? cur : [...cur, mid] };
  });
  const mods = item.groups.flatMap((g) => g.modifiers.filter((m) => (chosen[g.id] ?? []).includes(m.id)).map((m) => ({ id: m.id, name: m.name, priceDelta: m.priceDelta })));
  const unit = item.price + mods.reduce((a, m) => a + m.priceDelta, 0);
  const submit = () => {
    for (const g of item.groups) { const n = (chosen[g.id] ?? []).length; if (n < g.min) return setErr(`${g.name}: choose ${g.min === 1 ? "one" : g.min}`); }
    onAdd(mods, qty);
  };
  return (
    <Overlay onClose={onClose}>
      <div className="flex items-center justify-between border-b border-zinc-200 p-4"><h2 className="text-xl font-black">{item.name}</h2><button onClick={onClose} aria-label="Close" className="rounded-full p-2 hover:bg-zinc-100"><X /></button></div>
      <div className="space-y-5 p-4">
        {item.description && <p className="text-sm text-zinc-600">{item.description}</p>}
        {item.groups.map((g) => (
          <div key={g.id}>
            <p className="font-bold">{g.name} <span className="text-xs font-normal text-zinc-500">{g.min > 0 ? "(required)" : `(up to ${g.max})`}</span></p>
            <div className="mt-2 flex flex-wrap gap-2">
              {g.modifiers.map((m) => { const on = (chosen[g.id] ?? []).includes(m.id); return (
                <button key={m.id} onClick={() => toggle(g.id, m.id, g.max)} className={`rounded-full border px-3 py-2 text-sm font-semibold ${on ? "border-[#d62828] bg-red-50 text-[#d62828]" : "border-zinc-200"}`}>{m.name}{m.priceDelta > 0 ? ` +${formatPKR(m.priceDelta)}` : ""}</button>
              ); })}
            </div>
          </div>
        ))}
        {err && <p className="text-sm font-semibold text-red-600">{err}</p>}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3"><button onClick={() => setQty((q) => Math.max(1, q - 1))} className="flex h-10 w-10 items-center justify-center rounded-full border border-zinc-300"><Minus size={16} /></button><span className="w-6 text-center text-lg font-bold">{qty}</span><button onClick={() => setQty((q) => Math.min(20, q + 1))} className="flex h-10 w-10 items-center justify-center rounded-full border border-zinc-300"><Plus size={16} /></button></div>
          <button onClick={submit} className="btn-shine h-12 flex-1 rounded-full bg-[#d62828] font-bold text-white">Add · {formatPKR(unit * qty)}</button>
        </div>
      </div>
    </Overlay>
  );
}

function Checkout({ lines, total, deliveryCharge, shop, onClose, onDone }: { lines: Line[]; total: number; deliveryCharge: number; shop: { lat: number; lng: number; extraPerKm: number }; onClose: () => void; onDone: (o: { orderNo: string; total: number; id?: string; paidWith?: string }) => void }) {
  // How the customer pays: cash on delivery (as always) or sending the money first (UBL bank transfer), which staff check before accepting.
  const [payWith, setPayWith] = useState<"cod" | PayAccount["key"]>("cod");
  const [payRef, setPayRef] = useState("");
  const [proof, setProof] = useState<{ url?: string; preview?: string; busy?: boolean; error?: string }>({});
  const acct = PAY_ACCOUNTS.find((a) => a.key === payWith) ?? null;
  const [f, setF] = useState({ name: "", phone: "", whatsapp: "", address: "", note: "", company: "" });
  const [loc, setLoc] = useState<{ lat: number; lng: number } | null>(null);
  const [locMsg, setLocMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [clientId] = useState(() => crypto.randomUUID());
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));

  // The customer's location is asked for as soon as this window opens: the full address is filled in and the distance decides the delivery charge.
  const quote = loc ? quoteDelivery(distanceKm(shop, loc), shop.extraPerKm) : null;
  const grandTotal = total + (quote?.extra ?? 0);
  const outside = quote?.zone === "outside";

  const locate = () => {
    if (!navigator.geolocation) return setLocMsg("Your browser cannot share location. Please try another browser or call us.");
    setLocMsg("Finding your location…");
    navigator.geolocation.getCurrentPosition(async (p) => {
      const { latitude: lat, longitude: lng } = p.coords;
      setLoc({ lat, lng });
      setLocMsg("Location found ✓ Please check the address below and add your house number or landmark.");
      try { // coordinates → a readable address with as much detail as the map knows (OpenStreetMap), only because the customer shared their location
        const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&zoom=18&accept-language=en&lat=${lat}&lon=${lng}`);
        const j = (await r.json()) as { display_name?: string; name?: string; address?: Record<string, string> };
        const a = j.address ?? {};
        const parts = [a.house_number, j.name && j.name !== a.road ? j.name : "", a.road, a.neighbourhood || a.quarter, a.suburb || a.residential, a.village || a.town || a.city, a.county || a.state_district]
          .filter((x, i, all) => x && all.indexOf(x) === i);
        const text = parts.length >= 2 ? parts.join(", ") : j.display_name;
        if (text) setF((x) => ({ ...x, address: x.address.trim() ? x.address : text }));
      } catch { /* the customer can type the address */ }
    }, (e) => setLocMsg(e.code === 1 ? "Location is blocked. Please allow location for this site in your browser, then tap “Use my current location”." : "Could not get your location. Please tap “Use my current location” again."), { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 });
  };
  // 1) the phone number comes first: this device may know the customer completely, the shop may know the name and the area.
  // 2) when the address is not known yet, the location is asked for and fills the full address.
  const lastLookup = useRef("");
  const onPhone = async (value: string) => {
    const digits = value.replace(/\D/g, "").slice(-10);
    if (digits.length < 10 || lastLookup.current === digits) return;
    lastLookup.current = digits;
    try { // same device as a previous order: everything is remembered here (not sent anywhere)
      const mine = JSON.parse(localStorage.getItem("crsp.site.profile") ?? "null") as { phone: string; name: string; whatsapp?: string; address: string; lat?: number; lng?: number } | null;
      if (mine && mine.phone === digits) {
        setF((x) => ({ ...x, name: x.name || mine.name, whatsapp: x.whatsapp || mine.whatsapp || "", address: x.address || mine.address }));
        if (mine.lat != null && mine.lng != null) setLoc({ lat: mine.lat, lng: mine.lng });
        setLocMsg(mine.lat != null ? `Welcome back${mine.name ? `, ${mine.name.split(" ")[0]}` : ""}! We filled in your last details. Tap “Use my current location” only if you are somewhere else.` : "Welcome back! We filled in your last details.");
        if (mine.lat == null) locate();
        return;
      }
    } catch { /* private mode */ }
    setLocMsg("Checking your number…");
    const r = await lookupWebsitePhone(value).catch(() => null);
    if (r?.found) {
      setF((x) => ({ ...x, name: x.name || r.firstName }));
      setLocMsg(`Welcome back${r.firstName ? `, ${r.firstName}` : ""}!${r.area ? ` We have your area (${r.area}).` : ""} For your safety we do not show the full address here: please allow your location below and we will fill it in.`);
    } else setLocMsg("We could not find your details from this number. Please allow your location below: we will fill in your full address from it.");
    locate();
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr("");
    const r = await placeWebsiteOrder({
      clientId, name: f.name, phone: f.phone, whatsapp: f.whatsapp || undefined, address: f.address, note: f.note || undefined, company: f.company || undefined,
      payWith, payRef: acct ? payRef : undefined, payProof: acct ? proof.url : undefined,
      lat: loc?.lat, lng: loc?.lng, lines: lines.map((l) => ({ itemId: l.itemId, quantity: l.qty, modifierIds: l.mods.map((m) => m.id) })),
    });
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    try { localStorage.setItem("crsp.site.profile", JSON.stringify({ phone: f.phone.replace(/\D/g, "").slice(-10), name: f.name, whatsapp: f.whatsapp, address: f.address, lat: loc?.lat, lng: loc?.lng })); } catch { /* private mode */ }
    if (acct) try { localStorage.setItem(PENDING_KEY, JSON.stringify({ id: clientId, orderNo: r.orderNo, at: Date.now() })); } catch { /* private mode */ }
    onDone({ orderNo: r.orderNo, total: r.total, id: clientId, paidWith: acct?.label });
  };
  const input = "h-12 w-full rounded-xl border border-zinc-300 bg-white px-3 outline-none focus:border-[#d62828]";
  return (
    <Overlay onClose={onClose}>
      <form onSubmit={submit}>
        <div className="relative border-b border-zinc-200 bg-white px-4 pb-4 pt-5 text-center">
          <button type="button" onClick={onClose} aria-label="Close" className="absolute right-3 top-3 rounded-full p-2 hover:bg-zinc-100"><X /></button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/site/map.png" alt="" width={200} height={200} className="mx-auto h-48 w-48 object-contain sm:h-56 sm:w-56" />
          <h2 className="mt-1 text-2xl font-black">Delivery details</h2>
          <p className="text-sm text-zinc-500">Enter your phone number first: we will fill in your details</p>
        </div>
        <div className="space-y-3 p-4">
          <input className={input} placeholder="Phone number first (03xx xxxxxxx)" inputMode="tel" value={f.phone} onChange={(e) => { set("phone", e.target.value); void onPhone(e.target.value); }} onBlur={() => void onPhone(f.phone)} required maxLength={20} autoComplete="tel" autoFocus />
          <input className={input} placeholder="Your name" value={f.name} onChange={(e) => set("name", e.target.value)} required maxLength={80} autoComplete="name" />
          <input className={input} placeholder="WhatsApp number (if different)" inputMode="tel" value={f.whatsapp} onChange={(e) => set("whatsapp", e.target.value)} maxLength={20} />
          <button type="button" onClick={locate} className="flex h-12 w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-[#d62828] font-bold text-[#d62828]"><LocateFixed size={18} />Use my current location</button>
          {locMsg && <p className="flex items-start gap-1.5 text-sm text-zinc-600"><MapPin size={14} className="mt-0.5 shrink-0" />{locMsg}</p>}
          {quote && (
            <div className={`rounded-xl p-3 text-sm font-semibold ${outside ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-800"}`}>
              {outside ? `You are about ${quote.km} km from our shop. Sorry, we deliver up to ${MAX_RADIUS_KM} km.`
                : <>About {quote.km} km from our shop{quote.zone === "extra" ? ` · extra delivery for ${quote.extraKm} km: ${formatPKR(quote.extra)}` : " · within our free delivery area"}.
                  {" "}Delivery: {deliveryCharge + quote.extra === 0 ? "FREE" : formatPKR(deliveryCharge + quote.extra)}{deliveryCharge === 0 && quote.extra === 0 ? " (order over Rs 1000)" : ""}</>}
            </div>
          )}
          <textarea className={`${input} h-24 py-2`} placeholder="Full delivery address (street, house no., landmark)" value={f.address} onChange={(e) => set("address", e.target.value)} required maxLength={300} />
          <input className={input} placeholder="Note for the kitchen (optional)" value={f.note} onChange={(e) => set("note", e.target.value)} maxLength={200} />
          <input tabIndex={-1} autoComplete="off" aria-hidden className="hidden" value={f.company} onChange={(e) => set("company", e.target.value)} />
          <PaymentChoice amount={grandTotal} payWith={payWith} setPayWith={setPayWith} payRef={payRef} setPayRef={setPayRef} proof={proof} setProof={setProof} />
          {err && <p className="rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-700">{err}</p>}
          <button disabled={busy || outside || !loc || !!proof.busy} className={`h-12 w-full rounded-full bg-[#d62828] font-bold text-white disabled:opacity-60 ${busy ? "shimmer-busy" : "btn-shine"}`}>{busy ? "Placing order…" : !loc ? "Share your location to continue" : outside ? "Outside our delivery area" : acct ? `Place order · ${formatPKR(grandTotal)} paid by ${acct.label}` : `Place order · ${formatPKR(grandTotal)} cash on delivery`}</button>
          <p className="text-center text-xs text-zinc-500">{acct ? "Your order is confirmed as soon as we have checked your payment." : "The final amount is confirmed by our kitchen."}</p>
        </div>
      </form>
    </Overlay>
  );
}

const PENDING_KEY = "crsp.site.paidOrder";

/** Cash on delivery, or pay first by bank transfer to UBL (IBAN) and send the transaction ID + screenshot. */
function PaymentChoice({ amount, payWith, setPayWith, payRef, setPayRef, proof, setProof }: {
  amount: number; payWith: string; setPayWith: (k: "cod" | PayAccount["key"]) => void; payRef: string; setPayRef: (v: string) => void;
  proof: { url?: string; preview?: string; busy?: boolean; error?: string }; setProof: (p: { url?: string; preview?: string; busy?: boolean; error?: string }) => void;
}) {
  const acct = PAY_ACCOUNTS.find((a) => a.key === payWith) ?? null;
  const [copied, setCopied] = useState("");
  const copy = (v: string) => { void navigator.clipboard?.writeText(v.replace(/\s/g, "")).then(() => { setCopied(v); setTimeout(() => setCopied(""), 1500); }); };
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setProof({ busy: true, preview: URL.createObjectURL(file) });
    try {
      const fd = new FormData();
      fd.append("file", await shrinkImage(file), "payment.jpg");
      const r = await uploadPaymentProof(fd);
      setProof(r.ok ? { url: r.url, preview: URL.createObjectURL(file) } : { error: r.error });
    } catch { setProof({ error: "Could not send the screenshot. You can still place the order with the transaction ID." }); }
  };
  const option = (key: "cod" | PayAccount["key"], label: React.ReactNode) => (
    <button type="button" onClick={() => setPayWith(key)} aria-pressed={payWith === key}
      className={`flex h-14 items-center justify-center gap-2 rounded-xl border-2 px-2 text-sm font-bold ${payWith === key ? "border-[#d62828] bg-red-50 text-zinc-900" : "border-zinc-200 bg-white text-zinc-700"}`}>{label}</button>
  );
  return (
    <div className="space-y-3 rounded-2xl border border-zinc-200 p-3">
      <p className="font-bold">How will you pay?</p>
      <div className="grid grid-cols-2 gap-2">
        {option("cod", "Cash on delivery")}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {PAY_ACCOUNTS.map((a) => <span key={a.key} className="contents">{option(a.key, <><img src={a.logo} alt="" width={24} height={24} className="h-6 w-6" />{a.label}</>)}</span>)}
      </div>
      {acct && (
        <div className="space-y-3 rounded-xl bg-zinc-50 p-3 text-sm">
          <p className="text-base font-bold">1. Send {formatPKR(amount)} to:</p>
          {acct.qr && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={acct.qr} alt={`${acct.label} QR code`} width={208} height={208} className="mx-auto h-52 w-52 rounded-lg bg-white" />
          )}
          <dl className="space-y-1.5">
            {[...(acct.number ? [[acct.numberLabel ?? "Account number", acct.number]] : []), ...(acct.tillId ? [["Till ID", acct.tillId]] : []), ...(acct.iban ? [["IBAN", acct.iban]] : [])].map(([k, v]) => (
              <div key={k} className="flex items-center justify-between gap-2 rounded-lg bg-white px-3 py-2">
                <div><dt className="text-xs text-zinc-500">{k}</dt><dd className="font-mono text-base font-bold">{v}</dd></div>
                <button type="button" onClick={() => copy(v)} className="rounded-full border border-zinc-300 px-3 py-1 text-xs font-bold">{copied === v ? "Copied" : "Copy"}</button>
              </div>
            ))}
            {acct.title && <div className="rounded-lg bg-white px-3 py-2"><dt className="text-xs text-zinc-500">Account name</dt><dd className="font-bold">{acct.title}</dd></div>}
            <div className="rounded-lg bg-white px-3 py-2"><dt className="text-xs text-zinc-500">Bank</dt><dd className="font-bold">{acct.label}</dd></div>
          </dl>
          <p className="text-base font-bold">2. Tell us the payment</p>
          <input className="h-12 w-full rounded-xl border border-zinc-300 bg-white px-3 font-mono outline-none focus:border-[#d62828]" placeholder={acct.refLabel}
            value={payRef} onChange={(e) => setPayRef(e.target.value)} required inputMode={acct.method === "easypaisa" ? "numeric" : "text"} maxLength={40} />
          <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border-2 border-dashed border-zinc-300 bg-white p-2 font-semibold text-zinc-700">
            <input type="file" accept="image/*" className="hidden" onChange={(e) => void pick(e.target.files?.[0])} />
            {proof.preview
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={proof.preview} alt="Your payment screenshot" className="h-16 w-12 rounded object-cover" />
              : <span className="flex h-12 w-12 items-center justify-center rounded-lg bg-zinc-100 text-xl">📎</span>}
            <span>{proof.busy ? "Sending the screenshot…" : proof.url ? "Screenshot added ✓ (tap to change)" : "Add the payment screenshot"}</span>
          </label>
          {proof.error && <p className="text-sm font-semibold text-red-700">{proof.error}</p>}
          <p className="text-xs text-zinc-500">We check the payment and then confirm your order. If it does not arrive, the order is not sent.</p>
        </div>
      )}
    </div>
  );
}

/** Phone photos are large: send a smaller JPEG (the text in the screenshot stays readable). */
async function shrinkImage(file: File): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    return await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("no blob"))), "image/jpeg", 0.85));
  } catch { return file; }
}

const STATUS_TEXT: Record<TrackedOrder["payment"], [string, string]> = {
  cod: ["Waiting for the kitchen", "bg-amber-50 text-amber-800"],
  checking: ["Payment being checked: your order is pending", "bg-amber-50 text-amber-800"],
  confirmed: ["Payment received: your order is confirmed and being prepared", "bg-emerald-50 text-emerald-800"],
  rejected: ["We could not confirm this payment. Please call or WhatsApp us.", "bg-red-50 text-red-700"],
};

/** Live state of a paid-first order: checked every 20 s while it is waiting (only while this is on screen). */
function PaymentStatus({ id, onFinal }: { id: string; onFinal?: (o: TrackedOrder) => void }) {
  const [o, setO] = useState<TrackedOrder | null>(null);
  useEffect(() => {
    let stop = false, timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      if (document.visibilityState === "visible") {
        const r = await trackWebsiteOrder(id).catch(() => null);
        if (stop) return;
        if (r) { setO(r); if (r.payment === "confirmed" || r.payment === "rejected") { onFinal?.(r); return; } }
      }
      timer = setTimeout(tick, 20_000);
    };
    void tick();
    return () => { stop = true; if (timer) clearTimeout(timer); };
  }, [id, onFinal]);
  const [text, tone] = STATUS_TEXT[o?.payment ?? "checking"];
  return <p className={`mt-2 rounded-xl px-3 py-2 text-sm font-bold ${tone}`}>{text}</p>;
}

/** Coming back to the site after paying: the order's state stays visible at the top until it is decided (or 12 hours pass). */
function PendingOrderBar() {
  const [p, setP] = useState<{ id: string; orderNo: string; at: number } | null>(null);
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    try {
      const v = JSON.parse(localStorage.getItem(PENDING_KEY) ?? "null") as { id: string; orderNo: string; at: number } | null;
      if (v && Date.now() - v.at < 12 * 3600_000) setP(v); else localStorage.removeItem(PENDING_KEY);
    } catch { /* private mode */ }
  }, []);
  const final = useMemo(() => () => { try { localStorage.removeItem(PENDING_KEY); } catch { /* private mode */ } }, []);
  if (!p || closed) return null;
  return (
    <div className="fixed inset-x-3 bottom-3 z-40 mx-auto max-w-md rounded-2xl border border-zinc-200 bg-white p-3 shadow-xl">
      <div className="flex items-center justify-between gap-2">
        <p className="font-bold">Your order #{p.orderNo}</p>
        <button onClick={() => setClosed(true)} aria-label="Close" className="rounded-full p-1 hover:bg-zinc-100"><X size={18} /></button>
      </div>
      <PaymentStatus id={p.id} onFinal={final} />
    </div>
  );
}
