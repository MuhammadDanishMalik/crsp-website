"use client";
import { Bricolage_Grotesque } from "next/font/google";
import { useEffect, useMemo, useRef, useState } from "react";
import { Clock, Flame, LocateFixed, Star, MapPin, Minus, Plus, ShoppingBag, X } from "lucide-react";
import { SHOP_PHONE } from "@/lib/domain/contact";
import { Logo } from "@/components/brand/logo";
import { formatPKR } from "@/lib/domain/money";
import { computeTotals, lineTotal } from "@/lib/domain/pricing";
import { deliveryChargeFor } from "@/lib/domain/delivery";
import { markNoDiscount } from "@/lib/domain/discount-scope";
import { openingOfferBps, OPENING_OFFER } from "@/lib/domain/opening-offer";
import { placeWebsiteOrder } from "@/lib/actions/orders";
import { lookupWebsitePhone } from "@/lib/actions/website-lookup";
import { MAX_RADIUS_KM, distanceKm, quoteDelivery } from "@/lib/domain/delivery-zone";
import type { PublicMenu, PosItem } from "@/lib/queries/menu";
import { SOCIALS, type SocialKey, type SocialLinks } from "@/lib/domain/social";
import { WhatsAppIcon } from "@/components/brand/whatsapp-icon";

const PHONE = SHOP_PHONE;
const display = Bricolage_Grotesque({ subsets: ["latin"], weight: ["700", "800"], display: "swap" }); // playful but grown-up
const RATE_URL = "https://www.google.com/search?kgmid=/g/11nw2dlqx_&hl=en-PK&q=CRSP&shem=epsd1,esd2e,ltae,rimspwouoe,sdpie&shndl=30&source=sh/x/loc/osrp/m5/1&kgs=b0f0058efcc035ea&utm_source=epsd1,esd2e,ltae,rimspwouoe,sdpie,sh/x/loc/osrp/m5/1&zx=1793112095256#lrd=0x39271980f6068057:0x776594746f9f7093,3,,,,";

type Line = { key: string; itemId: string; name: string; price: number; qty: number; mods: { id: string; name: string; priceDelta: number }[] };

/** Clean photo of a deal from the menu card (Deal 1–9). */
const dealImage = (name: string) => { const m = /^deal\s*(\d+)/i.exec(name); return m && Number(m[1]) <= 9 ? `/deals/deal-${m[1]}.jpg` : null; };
const imageOf = (i: PosItem) => dealImage(i.name); // only the deal photos from the menu card; regular items show no picture
export function SiteHome({ menu, orders, delivery, popular }: { popular: string[]; menu: PublicMenu; orders: { open: boolean; message: string; hours: string; social: SocialLinks }; delivery: { lat: number; lng: number; extraPerKm: number } }) {
  const closed = !orders.open;
  const [cat, setCat] = useState<string>("all");
  const [lines, setLines] = useState<Line[]>([]);
  const [pick, setPick] = useState<PosItem | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [checkout, setCheckout] = useState(false);
  const [done, setDone] = useState<null | { orderNo: string; total: number }>(null);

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
    <div className="min-h-screen bg-white text-zinc-900 antialiased">
      <header className="sticky top-0 z-30 border-b border-zinc-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4">
          <Logo height={36} priority />
          <div className="flex items-center gap-2">
            <a href={`tel:${PHONE.replace(/\s/g, "")}`} className="hidden rounded-full px-3 py-2 text-sm font-semibold text-zinc-600 hover:bg-zinc-100 sm:block">Call {PHONE}</a>
            <a href={RATE_URL} target="_blank" rel="noreferrer" className="btn-shine hidden h-11 items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-4 text-sm font-bold text-amber-800 sm:flex"><Star size={16} fill="currentColor" />Rate us</a>
            {!closed && <button onClick={() => setCartOpen(true)} className="btn-shine relative flex h-11 items-center gap-2 rounded-full bg-[#d62828] px-4 text-sm font-bold text-white shadow-sm active:scale-95">
              <ShoppingBag size={18} /> My basket
              {count > 0 && <span className="rounded-full bg-white px-2 text-xs font-black text-[#d62828]">{count}</span>}
            </button>}
          </div>
        </div>
      </header>

      <Hero items={menu.items} closed={closed} onAdd={(i) => (i.groups.length ? setPick(i) : add(i, []))} />
      <Facts closed={closed} hours={orders.hours} links={orders.social} />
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
      <PopularRow items={menu.items} popular={popular} closed={closed} onAdd={(i) => (i.groups.length ? setPick(i) : add(i, []))} />

      {deals.length > 0 && (
        <section className="mx-auto max-w-6xl px-4 pt-10">
          <h2 className={`${display.className} text-3xl font-extrabold tracking-tight`}>Deals</h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {deals.map((d) => <ItemCard key={d.id} badge={badgeOf(d.id, popular)} closed={closed} item={d} qty={qtyOf(d)} onChange={(n) => change(`${d.id}|`, n)} onAdd={() => (d.groups.length ? setPick(d) : add(d, []))} />)}
          </div>
        </section>
      )}

      <section id="menu" className="mx-auto max-w-6xl px-4 pt-10">
        <div className="sticky top-16 z-20 -mx-4 flex gap-2 overflow-x-auto border-b border-zinc-100 bg-white/95 px-4 py-3 backdrop-blur">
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

      <footer className="mt-16 border-t border-zinc-200 bg-zinc-50 py-8 text-center text-sm text-zinc-500">
        <p className="font-semibold text-zinc-700">CRSP · Watta Khail Chowk, Mianwali</p>
        <p className="mt-1">Call {PHONE}</p>
        <SocialRow links={orders.social} />
        <p className="mt-4"><a href={RATE_URL} target="_blank" rel="noreferrer" className="btn-shine inline-flex h-11 items-center gap-2 rounded-full border border-amber-300 bg-amber-50 px-5 font-bold text-amber-800"><Star size={16} fill="currentColor" />Rate us on Google</a></p>
        <p className="mt-3">Developed by <a href="https://orixto.com" target="_blank" rel="noreferrer" className="font-bold text-[#d62828] underline-offset-2 hover:underline">Orixto</a></p>
        <p className="mt-2"><a href="/?portal=1" className="text-xs text-zinc-400 hover:text-zinc-600">Staff login</a></p>
      </footer>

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
      {done && (
        <Overlay onClose={() => setDone(null)}>
          <div className="p-8 text-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/site/thankyou.png" alt="Thank you" width={420} height={358} className="mx-auto h-auto w-full max-w-sm object-contain" />
            <h2 className="mt-4 text-2xl font-black">Order #{done.orderNo} received!</h2>
            <p className="mt-2 text-zinc-600">Our kitchen will confirm your order shortly and call or WhatsApp you. Please keep your phone nearby.</p>
            <p className="mt-4 text-lg font-bold">Pay {formatPKR(done.total)} cash on delivery</p>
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

/** The top of the page: the brand on the left, the shop's own food photos on the right (they change by themselves). */
const HERO = [
  { match: /injected broast \(quarter\)/i, src: "/site/quarter-broast.jpg", big: "/site/hero-broast.jpg", name: "Quarter Injected Broast" },
  { match: /buffalo wings/i, src: "/site/hot-buffalo-wings.jpg", big: "/site/hero-wings.jpg", name: "Hot Buffalo Wings" },
];

function Hero({ items, closed, onAdd }: { items: PosItem[]; closed: boolean; onAdd: (item: PosItem) => void }) {
  const shots = HERO.map((h) => ({ ...h, item: items.find((i) => h.match.test(i.name) && i.available) }));
  const [at, setAt] = useState(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setTimeout(() => setAt((n) => (n + 1) % HERO.length), 5500);
    return () => clearTimeout(t);
  }, [at]);
  const shot = shots[at];
  return (
    <section aria-label="CRSP" className="relative isolate overflow-hidden bg-[#140b07] text-white">
      {/* the food fills the whole banner; the slow zoom makes it feel alive */}
      {shots.map((s, n) => (
        <img key={s.src} src={s.big} alt={s.name} loading={n === 0 ? "eager" : "lazy"} fetchPriority={n === 0 ? "high" : "auto"}
          className={`absolute inset-0 -z-10 h-full w-full object-cover transition-[opacity,transform] duration-[1200ms] ease-out md:object-[70%_center] ${n === at ? "scale-[1.03] opacity-100" : "scale-100 opacity-0"}`} />
      ))}
      <div aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-r from-[#140b07]/95 via-[#140b07]/45 to-transparent" />
      <div aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-t from-[#140b07]/70 via-transparent to-transparent md:from-[#140b07]/40" />
      <div className="mx-auto flex min-h-[560px] max-w-6xl flex-col justify-end px-4 pb-10 pt-40 md:min-h-[640px] md:justify-center md:pb-16 md:pt-16">
        <p className="inline-flex w-fit items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.18em] text-white/85 backdrop-blur">
          <span className="h-2 w-2 rounded-full bg-[#ff4d2e]" />Watta Khail Chowk, Mianwali
        </p>
        <h1 className={`${display.className} mt-5 max-w-xl text-[3.4rem] font-extrabold leading-[0.92] tracking-[-0.03em] md:text-[5.5rem]`}>
          Crispy outside.<br /><span className="text-[#ffb547]">Juicy</span> inside.
        </h1>
        <p className="mt-5 max-w-md text-lg text-white/80">Saudi style injected broast, smash burgers and saucy wings. Fried to order, delivered hot.</p>
        <div className="mt-8 flex flex-wrap items-center gap-3">
          <a href="#menu" className="inline-flex h-13 items-center rounded-full bg-[#ff4d2e] px-8 py-3.5 text-base font-bold text-white shadow-[0_10px_30px_-8px_rgba(255,77,46,.7)] hover:bg-[#ff6347]">See the menu</a>
          {!closed && shot.item && (
            <button onClick={() => onAdd(shot.item!)} className="inline-flex items-center gap-3 rounded-full bg-white/10 py-2 pl-5 pr-2 text-left backdrop-blur hover:bg-white/20">
              <span className="text-sm leading-tight"><span className="block font-semibold">{shot.name}</span><span className="text-white/70">{formatPKR(shot.item.price)}</span></span>
              <span className="rounded-full bg-white px-4 py-2 text-sm font-bold text-zinc-900">Add</span>
            </button>
          )}
        </div>
        <div className="mt-8 flex gap-2">
          {shots.map((s, n) => <button key={s.src} onClick={() => setAt(n)} aria-label={`Show ${s.name}`} className={`h-1.5 rounded-full transition-all ${n === at ? "w-10 bg-[#ff4d2e]" : "w-5 bg-white/35 hover:bg-white/60"}`} />)}
        </div>
      </div>
    </section>
  );
}

/** The practical facts a customer wants before ordering. */
function Facts({ closed, hours, links }: { closed: boolean; hours: string; links: SocialLinks }) {
  const facts = [
    { label: closed ? "Online orders" : "Open for orders", value: closed ? "Closed right now" : hours },
    { label: "Free delivery", value: "Over Rs 1,000, within 5 km" },
    { label: "Payment", value: "Cash on delivery" },
  ];
  return (
    <div className="border-t border-white/10 bg-[#140b07] text-white">
      <dl className="mx-auto grid max-w-6xl grid-cols-2 gap-x-4 gap-y-4 px-4 py-5 md:grid-cols-4">
        {facts.map((f) => <div key={f.label}><dt className="text-xs font-semibold uppercase tracking-wider text-zinc-400">{f.label}</dt><dd className="mt-1 text-sm font-semibold">{f.value}</dd></div>)}
        <div><dt className="text-xs font-semibold uppercase tracking-wider text-zinc-400">WhatsApp</dt><dd className="mt-1 text-sm font-semibold"><a className="underline-offset-4 hover:underline" href={`https://wa.me/92${PHONE.replace(/\D/g, "").replace(/^0/, "")}`} target="_blank" rel="noreferrer">{PHONE}</a>
          {SOCIALS.some((n) => links[n.key]) && <span className="mt-1 flex flex-wrap gap-x-3 text-zinc-300">{SOCIALS.filter((n) => links[n.key]).map((n) => <a key={n.key} className="underline-offset-4 hover:underline" href={links[n.key]} target="_blank" rel="noreferrer">{n.name}</a>)}</span>}</dd></div>
      </dl>
    </div>
  );
}

/** What sells most (from real sales): the two top deals and the top dishes that have a photo. */
function PopularRow({ items, popular, closed, onAdd }: { items: PosItem[]; popular: string[]; closed: boolean; onAdd: (item: PosItem) => void }) {
  const photoOf = (i: PosItem) => dealImage(i.name) ?? HERO.find((h) => h.match.test(i.name))?.src ?? (/oklahoma/i.test(i.name) ? "/site/beef-oklahoma.jpg" : null);
  const ranked = popular.map((id) => items.find((i) => i.id === id)).filter((i): i is PosItem => !!i && i.available && !!photoOf(i));
  const list = [...ranked.filter((i) => dealImage(i.name)), ...ranked.filter((i) => !dealImage(i.name))];
  for (const i of items) { if (list.length >= 4) break; if (i.available && photoOf(i) && !list.some((x) => photoOf(x) === photoOf(i))) list.push(i); }
  if (!list.length) return null;
  return (
    <section aria-label="Popular right now" className="mx-auto max-w-6xl px-4 pt-10">
      <h2 className={`${display.className} text-3xl font-extrabold tracking-tight`}>Popular right now</h2>
      <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        {list.slice(0, 4).map((i) => (
          <article key={i.id} className="flex flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white transition motion-safe:hover:-translate-y-1 hover:shadow-lg">
            <img src={photoOf(i)!} alt={i.name} className={`aspect-[4/3] w-full ${dealImage(i.name) ? "object-contain" : "object-cover"}`} />
            <div className="flex flex-1 flex-col border-t border-zinc-100 p-3">
              <h3 className={`${display.className} text-lg font-bold leading-snug tracking-tight`}>{i.name}</h3>
              {i.description && <p className="mt-1 line-clamp-2 text-xs text-zinc-500">{i.description}</p>}
              <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-3">
                <p className="font-black">{formatPKR(i.price)}</p>
                {!closed && <button onClick={() => onAdd(i)} aria-label={`Add ${i.name} to basket`} className="h-9 rounded-full bg-[#ff4d2e] px-4 text-sm font-bold text-white hover:bg-[#ff6347]">Add</button>}
              </div>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

const SOCIAL_ICON: Record<SocialKey, React.ReactNode> = {
  instagram: <><rect x="3" y="3" width="18" height="18" rx="5" /><circle cx="12" cy="12" r="4" /><circle cx="17.3" cy="6.7" r="0.6" fill="currentColor" /></>,
  facebook: <path d="M15 3h-2.5A4.5 4.5 0 0 0 8 7.5V10H5.5v3.5H8V21h3.5v-7.5H14l.5-3.5h-3V7.7c0-.8.4-1.2 1.3-1.2H15z" />,
  tiktok: <path d="M14 3v11.5a3.5 3.5 0 1 1-3.5-3.5M14 3c.4 2.8 2.2 4.6 5 5" />,
  youtube: <><rect x="2.5" y="5.5" width="19" height="13" rx="4" /><path d="m10 9 5 3-5 3z" fill="currentColor" /></>,
};

/** Follow us: the shop's pages set in Admin, plus WhatsApp. */
function SocialRow({ links }: { links: SocialLinks }) {
  const pill = "inline-flex h-10 items-center gap-2 rounded-full border border-zinc-200 bg-white px-4 text-sm font-bold text-zinc-800 hover:border-[#d62828] hover:text-[#d62828]";
  return (
    <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
      <a className={pill} href={`https://wa.me/92${PHONE.replace(/\D/g, "").replace(/^0/, "")}`} target="_blank" rel="noreferrer"><WhatsAppIcon size={18} />WhatsApp</a>
      {SOCIALS.filter((n) => links[n.key]).map((n) => (
        <a key={n.key} className={pill} href={links[n.key]} target="_blank" rel="noreferrer">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{SOCIAL_ICON[n.key]}</svg>{n.name}
        </a>
      ))}
    </div>
  );
}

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
      <img src={img} alt={item.name} loading="lazy" className="aspect-[2/1] w-full bg-white object-contain" />
      <div className="flex items-end justify-between gap-3 p-4 pt-1">
        <div className="min-w-0"><p className="font-bold leading-tight">{item.name}</p>{item.description && <p className="mt-1 line-clamp-2 text-xs text-zinc-500">{item.description}</p>}<p className="mt-1 text-lg font-black text-[#d62828]">{formatPKR(item.price)}</p></div>
        {control}
      </div>
    </div>
  ) : (
    <div className="flex items-center gap-3 rounded-2xl border border-zinc-200 bg-white p-3 shadow-sm">
      {img && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={img} alt="" loading="lazy" width={96} height={96} className="h-24 w-24 shrink-0 object-contain" />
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

function Checkout({ lines, total, deliveryCharge, shop, onClose, onDone }: { lines: Line[]; total: number; deliveryCharge: number; shop: { lat: number; lng: number; extraPerKm: number }; onClose: () => void; onDone: (o: { orderNo: string; total: number }) => void }) {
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
      lat: loc?.lat, lng: loc?.lng, lines: lines.map((l) => ({ itemId: l.itemId, quantity: l.qty, modifierIds: l.mods.map((m) => m.id) })),
    });
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    try { localStorage.setItem("crsp.site.profile", JSON.stringify({ phone: f.phone.replace(/\D/g, "").slice(-10), name: f.name, whatsapp: f.whatsapp, address: f.address, lat: loc?.lat, lng: loc?.lng })); } catch { /* private mode */ }
    onDone({ orderNo: r.orderNo, total: r.total });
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
          {err && <p className="rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-700">{err}</p>}
          <button disabled={busy || outside || !loc} className={`h-12 w-full rounded-full bg-[#d62828] font-bold text-white disabled:opacity-60 ${busy ? "shimmer-busy" : "btn-shine"}`}>{busy ? "Placing order…" : !loc ? "Share your location to continue" : outside ? "Outside our delivery area" : `Place order · ${formatPKR(grandTotal)} cash on delivery`}</button>
          <p className="text-center text-xs text-zinc-500">The final amount is confirmed by our kitchen.</p>
        </div>
      </form>
    </Overlay>
  );
}
