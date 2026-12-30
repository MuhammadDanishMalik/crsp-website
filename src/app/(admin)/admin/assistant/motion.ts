/** GSAP for the assistant page only, loaded after the page is usable. Without it (or with reduced motion) everything simply appears. */
type Gsap = typeof import("gsap").gsap;
let gsap: Gsap | null = null;
let asked = false;

export function loadMotion() {
  if (asked || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  asked = true;
  import("gsap").then((m) => { gsap = m.gsap; }).catch(() => { /* no animation */ });
}
/** The shop PC (2 cores, no usable graphics card): short entrances only, nothing that keeps moving. */
const weak = () => ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8) <= 2 || (navigator.hardwareConcurrency ?? 8) <= 4;

/** A new answer: words come out of a blur one after another, cards and next questions land last. The old shop PC gets the lines without the blur. */
export function enter(el: HTMLElement | null) {
  if (!el || !gsap || el.dataset.shown) return;
  el.dataset.shown = "1";
  const q = (s: string) => el.querySelectorAll(s), words = q("[data-word]"), long = Math.min(2.2, words.length * 0.035);
  const t = gsap.timeline({ defaults: { ease: "power2.out", clearProps: "transform,opacity,filter" } });
  if (!weak() && words.length) t.from(words, { opacity: 0, filter: "blur(8px)", y: 4, duration: 0.45, stagger: { amount: long } }, 0);
  else if (q("[data-line]").length) t.from(q("[data-line]"), { y: 8, opacity: 0, duration: 0.3, stagger: { amount: 0.5 } }, 0);
  const after = weak() ? 0.4 : long * 0.7;
  if (q("[data-card]").length) t.from(q("[data-card]"), { y: 20, scale: 0.96, opacity: 0, duration: 0.5, ease: "back.out(1.5)", stagger: 0.1 }, after);
  if (q("[data-next]").length) t.from(q("[data-next]"), { y: 10, opacity: 0, duration: 0.35, stagger: 0.08 }, after + 0.2);
  return () => { t.progress(1).kill(); delete el.dataset.shown; };
}
/** One step of the work sliding in. */
export function enterStep(el: HTMLElement | null) {
  if (!el || !gsap || el.dataset.shown) return;
  el.dataset.shown = "1";
  const t = gsap.from(el, { x: -14, opacity: 0, duration: 0.35, ease: "power3.out", clearProps: "transform,opacity" });
  return () => { t.progress(1).kill(); delete el.dataset.shown; }; // cut short: everything must end up visible
}
/** What was found, unfolding under its step. */
export function enterPreview(el: HTMLElement | null) {
  if (!el || !gsap || el.dataset.shown) return;
  el.dataset.shown = "1";
  const t = gsap.timeline().from(el, { y: -8, scale: 0.97, opacity: 0, duration: 0.4, ease: "back.out(1.4)", transformOrigin: "0 0", clearProps: "transform,opacity" });
  const rows = el.querySelectorAll("[data-row]");
  if (rows.length) t.from(rows, { x: -8, opacity: 0, duration: 0.25, stagger: 0.05, clearProps: "transform,opacity" }, 0.12);
  return () => { t.progress(1).kill(); delete el.dataset.shown; }; // cut short: everything must end up visible
}
/** Cards rise one after another, bars grow from their baseline. */
export function enterVisual(el: HTMLElement | null) {
  if (!el || !gsap || el.dataset.shown) return;
  el.dataset.shown = "1";
  const q = (s: string) => el.querySelectorAll(s);
  const t = gsap.timeline({ defaults: { clearProps: "transform,opacity" } }).from(q("[data-tile]"), { y: 18, scale: 0.95, opacity: 0, duration: 0.45, ease: "back.out(1.5)", stagger: 0.07 });
  if (q("[data-bar=y]").length) t.from(q("[data-bar=y]"), { scaleY: 0, duration: 0.5, ease: "power3.out", stagger: { amount: weak() ? 0 : 0.35 } }, 0.2);
  if (q("[data-bar=x]").length) t.from(q("[data-bar=x]"), { scaleX: 0, duration: 0.5, ease: "power3.out", stagger: { amount: weak() ? 0 : 0.3 } }, 0.3);
  return () => { t.progress(1).kill(); delete el.dataset.shown; };
}
