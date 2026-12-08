"use client";
import { Oswald } from "next/font/google";
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Clock, Flame, LocateFixed, Star, MapPin, Minus, Plus, ShoppingBag, X } from "lucide-react";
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
const display = Oswald({ subsets: ["latin"], weight: ["700"], display: "swap" });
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

      <section className="border-b border-zinc-100 bg-white">
        <div className="mx-auto max-w-6xl px-4 pb-8 pt-4 text-center sm:pt-6">
          <BannerSlider slides={bannerSlides(menu.items, popular)} closed={closed} onAdd={(i) => (i.groups.length ? setPick(i) : add(i, []))} />
          <p className="mt-7 text-xs font-bold uppercase tracking-widest text-[#d62828] sm:text-sm">CRSP Watta Khail Chowk · Mianwali</p>
          <h1 className="mt-1 text-3xl font-black tracking-tight sm:text-4xl">Crispy. Juicy. Spicy.</h1>
          <p className="mx-auto mt-3 max-w-xl text-zinc-600">Real Saudi-style spicy injected broast, burgers, wraps, wings and deals — hot to your door. Pay cash on delivery.</p>
          {closed ? <ClosedNotice message={orders.message} /> : <OpenNotice hours={orders.hours} />}
          <SocialRow links={orders.social} />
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
          <div className="mt-6"><a href="#menu" className="btn-shine inline-block rounded-full bg-zinc-900 px-6 py-3 font-bold text-white hover:bg-zinc-700">See the menu</a></div>
        </div>
      </section>

      {deals.length > 0 && (
        <section className="mx-auto max-w-6xl px-4 pt-10">
          <h2 className="text-2xl font-black">Deals</h2>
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
            <h2 className="text-2xl font-black">{c.name}</h2>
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

/** Shown at the top while the kitchen is flooded with opening-week orders. */
/* eslint-disable @next/next/no-img-element */
type Choice = { key: string; label: string; price: number; add: () => void };
type Offer = { id: string; title: string; line: string; photos: { src: string; alt: string }[]; choices: Choice[] };

/** Poster style offer: cream card, big name and price, photo on one side. Pick a size, the price changes; tap the small photos to look. */
function OfferCard({ offer, flip, closed }: { offer: Offer; flip: boolean; closed: boolean }) {
  const [choice, setChoice] = useState(0);
  const [photo, setPhoto] = useState(0);
  const [added, setAdded] = useState(false);
  useEffect(() => { if (!added) return; const t = setTimeout(() => setAdded(false), 1600); return () => clearTimeout(t); }, [added]);
  const c = offer.choices[Math.min(choice, offer.choices.length - 1)];
  if (!c) return null;
  const rupees = Math.round(c.price / 100).toLocaleString("en-PK");
  return (
    <section aria-labelledby={offer.id} className={`group relative flex flex-col overflow-hidden rounded-[2rem] bg-[#fdf3dc] shadow-lg transition-shadow hover:shadow-2xl sm:min-h-[340px] ${flip ? "sm:flex-row-reverse" : "sm:flex-row"}`}>
      <div className="relative h-60 shrink-0 overflow-hidden sm:h-auto sm:w-[52%]">
        <img src={offer.photos[photo].src} alt={offer.photos[photo].alt} loading="lazy" className="absolute inset-0 h-full w-full object-cover motion-safe:transition-transform motion-safe:duration-500 motion-safe:group-hover:scale-105" />
        {offer.photos.length > 1 && (
          <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 gap-2">
            {offer.photos.map((ph, n) => (
              <button key={ph.src} onClick={() => setPhoto(n)} aria-label={`Photo ${n + 1}`} aria-pressed={n === photo} className={`h-12 w-12 overflow-hidden rounded-xl border-2 shadow ${n === photo ? "border-[#e63312]" : "border-white/80"}`}>
                <img src={ph.src} alt="" loading="lazy" className="h-full w-full object-cover" />
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col justify-center p-6 sm:p-8">
        <h2 id={offer.id} className={`${display.className} text-4xl font-bold uppercase leading-[1.05] text-[#2b2b2b] sm:text-5xl`}>{offer.title}</h2>
        <p className="mt-2 font-semibold text-zinc-600">{offer.line}</p>
        {offer.choices.length > 1 && (
          <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Choose size">
            {offer.choices.map((x, n) => (
              <button key={x.key} onClick={() => setChoice(n)} aria-pressed={n === choice} className={`h-10 rounded-full border-2 px-4 text-sm font-bold ${n === choice ? "border-[#e63312] bg-[#e63312] text-white" : "border-[#e63312]/30 bg-white text-zinc-800"}`}>{x.label}</button>
            ))}
          </div>
        )}
        <div className="mt-4 flex items-end gap-2 text-[#e63312]">
          <span className="pb-2 text-sm font-bold leading-tight text-zinc-600">only<br /><span className="text-xl text-[#2b2b2b]">Rs</span></span>
          <span className={`${display.className} text-7xl font-bold leading-none tabular-nums`}>{rupees}</span>
          {offer.choices.length === 1 && <span className="pb-2 text-sm font-bold text-zinc-600">{c.label}</span>}
        </div>
        {!closed && (
          <button onClick={() => { c.add(); setAdded(true); }} className="btn-shine mt-5 h-12 w-full rounded-full bg-[#e63312] px-8 font-bold text-white active:scale-[.98] sm:w-fit">{added ? "Added ✓" : "Add to basket"}</button>
        )}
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
    { id: "broast-title", title: "Injected Broast", line: "Spicy Saudi style, with fries and sauce dip", choices: sizes(/injected broast/i), photos: [{ src: "/site/quarter-broast.jpg", alt: "CRSP quarter spicy injected broast with fries" }] },
    { id: "wings-title", title: "Buffalo Wings", line: "Hot buffalo sauce and chilli flakes", choices: sizes(/buffalo wings/i), photos: [{ src: "/site/hot-buffalo-wings.jpg", alt: "A box of CRSP hot buffalo wings" }] },
    { id: "beef-title", title: "Beef Oklahoma", line: "Smashed beef, melted cheese and onions", choices: beefChoices, photos: [{ src: "/site/beef-oklahoma.jpg", alt: "Double patty Beef Oklahoma smash burger" }] },
    { id: "strips-title", title: "Chicken Strips", line: "Crispy outside, juicy inside", choices: sizes(/chicken strips/i), photos: [
      { src: "/site/chicken-strips-1.jpg", alt: "A crispy chicken strip broken open" }, { src: "/site/chicken-strips-2.jpg", alt: "A chicken strip with creamy sauce" }, { src: "/site/chicken-strips-3.jpg", alt: "Chicken strips with ketchup and mayo" },
    ] },
  ].filter((o) => o.choices.length);
  if (!offers.length) return null;
  return (
    <div className="mt-14 bg-[#e63312] px-4 py-8 sm:py-12">
      <div className="mx-auto grid max-w-5xl gap-5">
        {offers.map((o, n) => <OfferCard key={o.id} offer={o} flip={n % 2 === 0} closed={closed} />)}
      </div>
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

/** Photos we have, matched by dish name; the banner shows only dishes that really sell and have a picture. */
const BANNER_PHOTOS: { match: RegExp; src: string; contain?: boolean; line: string }[] = [
  { match: /injected broast/i, src: "/site/quarter-broast.jpg", line: "Saudi style spicy broast, juicy inside and crispy outside" },
  { match: /chicken strips/i, src: "/site/chicken-strips-1.jpg", line: "Crispy outside, juicy inside" },
  { match: /buffalo wings/i, src: "/site/hot-buffalo-wings.jpg", line: "Hot buffalo sauce and chilli flakes" },
  { match: /oklahoma/i, src: "/site/beef-oklahoma.jpg", line: "Smashed beef, melted cheese and onions" },
];
type Slide = { item: PosItem; src: string; contain: boolean; line: string; badge: string | null };

function bannerSlides(items: PosItem[], popular: string[]): Slide[] {
  const slideFor = (item: PosItem): Slide | null => {
    const deal = dealImage(item.name);
    if (deal) return { item, src: deal, contain: true, line: item.description ?? "", badge: badgeOf(item.id, popular) };
    const p = BANNER_PHOTOS.find((x) => x.match.test(item.name));
    return p ? { item, src: p.src, contain: !!p.contain, line: p.line, badge: badgeOf(item.id, popular) } : null;
  };
  const ranked = popular.map((id) => items.find((i) => i.id === id)).filter((i): i is PosItem => !!i && i.available);
  const deals = ranked.filter((i) => dealImage(i.name));
  const slides = [...deals, ...ranked.filter((i) => !dealImage(i.name))].map(slideFor).filter((x): x is Slide => !!x);
  // with little sales history, fill up from the photos so the banner is never empty
  for (const i of items.filter((x) => x.available)) { if (slides.length >= 4) break; const sl = slideFor(i); if (sl && !slides.some((x) => x.src === sl.src)) slides.push(sl); }
  return slides.filter((x, n) => slides.findIndex((y) => y.src === x.src) === n).slice(0, 5);
}

/** Swipeable promotional banner; moves on by itself unless the visitor is touching it or prefers no motion. */
function BannerSlider({ slides, closed, onAdd }: { slides: Slide[]; closed: boolean; onAdd: (item: PosItem) => void }) {
  const track = useRef<HTMLDivElement>(null);
  const paused = useRef(false);
  const [at, setAt] = useState(0);
  const go = (n: number) => { const el = track.current; if (el) el.scrollTo({ left: ((n + slides.length) % slides.length) * el.clientWidth, behavior: "smooth" }); };
  useEffect(() => {
    if (slides.length < 2 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => {
      const el = track.current;
      if (!el || paused.current || document.hidden) return;
      el.scrollTo({ left: ((Math.round(el.scrollLeft / el.clientWidth) + 1) % slides.length) * el.clientWidth, behavior: "smooth" });
    }, 5000);
    return () => clearInterval(t);
  }, [slides.length]);
  if (!slides.length) return null;
  return (
    <section aria-label="Popular right now" className="relative text-left" onPointerEnter={() => { paused.current = true; }} onPointerLeave={() => { paused.current = false; }}
      onTouchStart={() => { paused.current = true; }} onTouchEnd={() => { setTimeout(() => { paused.current = false; }, 4000); }}>
      <div ref={track} onScroll={(e) => setAt(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))} className="flex snap-x snap-mandatory overflow-x-auto rounded-[2rem] border-4 border-[#e63312] bg-[#fdf3dc] shadow-xl [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {slides.map((sl, n) => (
          <article key={sl.item.id} className="relative grid w-full shrink-0 snap-start grid-cols-1 content-start overflow-hidden bg-[#fdf3dc] text-[#2b2b2b] sm:grid-cols-[1fr_1.1fr] sm:content-stretch">
            {/* slanted red stripes, poster style */}
            <span aria-hidden className="pointer-events-none absolute -right-16 top-0 hidden h-full w-24 -skew-x-12 bg-[#e63312] sm:block" />
            <span aria-hidden className="pointer-events-none absolute -right-2 top-0 hidden h-full w-3 -skew-x-12 translate-x-[-72px] bg-[#e63312]/60 sm:block" />
            <div className="relative order-2 flex flex-col justify-start gap-1.5 p-5 pb-11 sm:order-1 sm:justify-center sm:py-9 sm:pl-16 sm:pr-4">
              <p className="flex items-center gap-2 text-sm font-bold text-[#e63312]">{sl.badge ? <Badge text={sl.badge} /> : null}<span>The best option of the day</span></p>
              <h2 className={`${display.className} text-4xl font-bold uppercase leading-[1.02] sm:text-6xl`}>{sl.item.name.replace(/\s*\(.*\)$/, "")}</h2>
              {sl.line && <p className="line-clamp-2 text-sm font-semibold text-zinc-600 sm:text-base">{sl.line}</p>}
              <div className="flex items-end gap-2 text-[#e63312]">
                <span className="pb-1.5 text-xs font-bold leading-tight text-zinc-600">only<br /><span className="text-lg text-[#2b2b2b]">Rs</span></span>
                <span className={`${display.className} text-6xl font-bold leading-none tabular-nums sm:text-7xl`}>{Math.round(sl.item.price / 100).toLocaleString("en-PK")}</span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
                {!closed && <button onClick={() => onAdd(sl.item)} className="btn-shine h-12 rounded-full bg-[#e63312] px-7 font-bold text-white active:scale-[.98]">Order now</button>}
                <a href={`tel:${PHONE.replace(/\s/g, "")}`} className="text-sm font-bold">Call us: {PHONE}</a>
              </div>
            </div>
            <div className="relative order-1 flex h-56 items-center justify-center p-3 sm:order-2 sm:h-[400px] sm:p-6">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={sl.src} alt={sl.item.name} loading={n === 0 ? "eager" : "lazy"} className={sl.contain
                ? "h-full w-full rounded-3xl border-4 border-white bg-white object-contain shadow-xl"
                : "aspect-square h-full rounded-full border-[6px] border-white object-cover shadow-xl"} />
            </div>
          </article>
        ))}
      </div>
      {slides.length > 1 && (
        <>
          <button onClick={() => go(at - 1)} aria-label="Previous" className="absolute left-2 top-[104px] hidden h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-zinc-900 shadow sm:top-1/2 sm:flex"><ChevronLeft size={20} /></button>
          <button onClick={() => go(at + 1)} aria-label="Next" className="absolute right-2 top-[104px] hidden h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-zinc-900 shadow sm:top-1/2 sm:flex"><ChevronRight size={20} /></button>
          <div className="absolute inset-x-0 bottom-3 flex justify-center gap-1.5">
            {slides.map((sl, n) => <button key={sl.item.id} onClick={() => go(n)} aria-label={`Show ${sl.item.name}`} className={`h-2 rounded-full transition-all ${n === at ? "w-6 bg-[#d62828]" : "w-2 bg-zinc-400/70"}`} />)}
          </div>
        </>
      )}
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

function OpenNotice({ hours }: { hours: string }) {
  return (
    <div role="status" className="mx-auto mt-5 flex max-w-xl items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-left text-sm text-emerald-900">
      <Clock size={22} className="mt-0.5 shrink-0" />
      <p><b>Our website is open and we are taking orders.</b><span className="mt-1 block">Order timing: <b>{hours}</b></span></p>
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
