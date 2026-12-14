"use client";
import Image from "next/image";
import { useEffect, useRef } from "react";

/**
 * Website opening screen (about 4.5 s, once per visit): the CRSP logo twists in in 3D, lands with a smash and a burst,
 * a shine runs over it, the words spin in, then it zooms away onto the site. Server-rendered so it covers the page from
 * the first paint. Never blocks the site: tap to skip, reduced-motion users get a short fade, and if script never runs a
 * CSS timer hides it after 6 s. GSAP is loaded only here (website home), never on the till screens.
 * Old phones: every tween moves only transform/opacity (no repaint per frame: no clip-path, background-position,
 * letter-spacing), moving parts sit on their own GPU layer, and a weak phone (<= 2 GB or <= 4 cores) skips the
 * sunburst, shine and crumbs and runs a bit faster.
 */
export const SPLASH_SEEN = "crsp.splash.seen";
/** Runs before the page paints: a visitor who already saw it this visit goes straight to the menu. */
export const SPLASH_SCRIPT = `try{if(sessionStorage.getItem("${SPLASH_SEEN}"))document.documentElement.classList.add("crsp-splash-seen")}catch(e){}`;

const WORDS = [["Crispy.", "#18181b"], ["Fresh.", "#e30f22"], ["Hot.", "#18181b"]] as const;
const TAGLINE = WORDS.map((w) => w[0]).join(" ");
const BITS = ["#e30f22", "#fbbf24", "#e30f22", "#f97316", "#fde68a", "#e30f22", "#fbbf24", "#b91c1c", "#f97316", "#e30f22", "#fbbf24", "#fde68a", "#e30f22", "#f97316"];
const CHECKER = "repeating-conic-gradient(#e30f22 0 25%, transparent 0 50%) 0 0 / 28px 28px";

export function Splash() {
  const root = useRef<HTMLDivElement>(null);
  const tl = useRef<{ timeScale: (n: number) => unknown; kill: () => void } | null>(null);

  useEffect(() => {
    const el = root.current;
    const html = document.documentElement;
    if (!el || html.classList.contains("crsp-splash-seen")) return;
    try { sessionStorage.setItem(SPLASH_SEEN, "1"); } catch { /* private mode */ }
    let cancelled = false;
    html.style.overflow = "hidden";
    const done = () => { el.style.display = "none"; html.style.overflow = ""; };
    const q = (s: string) => el.querySelectorAll(s);

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      el.querySelector<HTMLElement>("[data-s=stage]")?.style.setProperty("visibility", "visible");
      el.style.transition = "opacity .4s"; el.style.opacity = "0";
      const t = setTimeout(done, 700);
      return () => { clearTimeout(t); html.style.overflow = ""; };
    }

    const nav = navigator as Navigator & { deviceMemory?: number };
    const lite = (nav.deviceMemory ?? 8) <= 2 || (nav.hardwareConcurrency ?? 8) <= 4;

    void import("gsap").then(({ gsap }) => {
      if (cancelled) return;
      el.style.animation = "none"; // the script runs: the CSS safety timers are not needed
      const stage = el.querySelector<HTMLElement>("[data-s=stage]");
      const logo = q("[data-s=logo3d]"), bits = q("[data-s=bit]");
      if (lite) q("[data-s=rays],[data-s=shine],[data-s=bit]").forEach((n) => n.remove());
      gsap.set(q("[data-s=logo3d],[data-s=ring],[data-s=rays],[data-s=band-top],[data-s=band-bottom],[data-s=word]"), { willChange: "transform, opacity", force3D: true });
      gsap.set(logo, { transformPerspective: 900, transformOrigin: "50% 60%" });
      const t = gsap.timeline({ defaults: { ease: "power3.out" }, onComplete: done });
      // backdrop: sunburst turning, check strips fading in and gliding opposite ways (transform only)
      if (!lite) t.fromTo(q("[data-s=rays]"), { rotation: -20, opacity: 0, scale: 0.7 }, { rotation: 40, opacity: 1, scale: 1, duration: 4.4, ease: "none" }, 0);
      t.fromTo(q("[data-s=band-top]"), { x: 0 }, { x: 224, duration: 4.2, ease: "none" }, 0)
        .fromTo(q("[data-s=band-bottom]"), { x: 0 }, { x: -224, duration: 4.2, ease: "none" }, 0)
        .from(q("[data-s=band-top],[data-s=band-bottom]"), { opacity: 0, duration: 0.5 }, 0)
        .from(q("[data-s=ring]"), { scale: 0, rotation: -120, duration: 0.9, ease: "elastic.out(1, 0.55)" }, 0.15)
        .fromTo(q("[data-s=dash]"), { rotation: 0 }, { rotation: 240, duration: 4.2, ease: "none" }, 0.15)
        // logo twists and spins in from far away …
        .from(logo, { rotation: -220, rotationY: 160, z: -600, scale: 0.1, opacity: 0, duration: 1.05, ease: "back.out(1.3)" }, 0.3)
        // … lands with a smash (squash and spring back) and a burst of crumbs
        .to(logo, { scaleY: 0.78, scaleX: 1.16, duration: 0.12, ease: "power2.in" }, 1.35)
        .to(logo, { scaleY: 1, scaleX: 1, duration: 0.7, ease: "elastic.out(1.1, 0.35)" }, 1.47);
      if (!lite) {
        t.fromTo(bits, { x: 0, y: 0, scale: 0, opacity: 1 }, {
          x: (i: number) => Math.cos((i / bits.length) * Math.PI * 2 + 0.3) * (150 + (i % 3) * 45),
          y: (i: number) => Math.sin((i / bits.length) * Math.PI * 2 + 0.3) * (110 + (i % 4) * 30),
          scale: (i: number) => 0.6 + (i % 3) * 0.35, rotation: (i: number) => (i % 2 ? 180 : -180), duration: 0.9, ease: "expo.out",
        }, 1.4)
          .to(bits, { opacity: 0, duration: 0.5, ease: "power1.in" }, 1.95)
          .fromTo(q("[data-s=shine-bar]"), { xPercent: -120 }, { xPercent: 260, duration: 0.8, ease: "power2.inOut" }, 1.75);
      }
      // a full 3D twirl, then a little twist back and forth while the words spin in
      t.to(logo, { rotationY: "+=360", duration: 0.9, ease: "power2.inOut" }, 2.0)
        .to(logo, { rotation: -6, duration: 0.25, ease: "sine.inOut", yoyo: true, repeat: 3 }, 2.9)
        .from(q("[data-s=word]"), { y: -50, opacity: 0, rotationY: -270, rotation: (i: number) => [-25, 20, -15][i] ?? 0, scale: 1.5, duration: 0.75, stagger: 0.2, ease: "back.out(1.8)" }, 1.6)
        .from(q("[data-s=place]"), { opacity: 0, y: 10, duration: 0.5 }, 2.35)
        // exit: logo spins away, words twist off, then the whole screen zooms and fades onto the site
        .to(logo, { rotation: 200, rotationY: 90, scale: 0.2, opacity: 0, duration: 0.55, ease: "back.in(1.4)" }, 3.75)
        .to(q("[data-s=word]"), { rotation: (i: number) => [-90, 0, 90][i] ?? 0, y: (i: number) => [40, 60, 40][i] ?? 0, opacity: 0, duration: 0.4, stagger: 0.05, ease: "power2.in" }, 3.7)
        .to(q("[data-s=place]"), { opacity: 0, duration: 0.3 }, 3.7)
        .to(q("[data-s=ring]"), { rotation: 180, scale: 0.6, duration: 0.6, ease: "power2.in" }, 3.75)
        .to(el, { opacity: 0, scale: 1.08, duration: 0.5, ease: "power2.in" }, 4.05);
      if (lite) t.timeScale(1.25);
      tl.current = t;
      if (stage) { stage.style.animation = "none"; stage.style.visibility = "visible"; } // shown only now, already at the start positions
    }).catch(done);
    return () => { cancelled = true; tl.current?.kill(); html.style.overflow = ""; };
  }, []);

  const skip = () => { if (tl.current) tl.current.timeScale(5); else if (root.current) root.current.style.display = "none"; document.documentElement.style.overflow = ""; };

  return (
    <div ref={root} id="crsp-splash" role="presentation" onClick={skip}
      className="fixed inset-0 z-[100] cursor-pointer overflow-hidden bg-[#fbf5ea] [.crsp-splash-seen_&]:hidden"
      style={{ animation: "crsp-splash-safety 0s linear 6s forwards" }}>
      <style>{`@keyframes crsp-splash-safety{to{visibility:hidden;pointer-events:none}}@keyframes crsp-splash-show{to{visibility:visible}}`}</style>
      {/* hidden until GSAP has put everything at its start position (no jump); shown anyway after 1.2 s without script */}
      <div data-s="stage" className="absolute inset-0 flex flex-col items-center justify-center" style={{ visibility: "hidden", animation: "crsp-splash-show 0s linear 1.2s forwards" }}>
      <div data-s="rays" aria-hidden className="absolute left-1/2 top-1/2 -ml-[min(60vmax,560px)] -mt-[min(60vmax,560px)] h-[min(120vmax,1120px)] w-[min(120vmax,1120px)] rounded-full"
        style={{ background: "repeating-conic-gradient(#fff3d6 0 7.5deg, transparent 7.5deg 15deg)", WebkitMaskImage: "radial-gradient(circle, #000 20%, transparent 62%)", maskImage: "radial-gradient(circle, #000 20%, transparent 62%)" }} />
      <div data-s="band-top" className="absolute -left-[224px] right-0 top-[9%] h-14" style={{ background: CHECKER }} />
      <div data-s="band-bottom" className="absolute -right-[224px] left-0 bottom-[9%] h-14" style={{ background: CHECKER, backgroundPosition: "14px 0" }} />
      <div data-s="ring" className="absolute flex h-[min(80vw,440px)] w-[min(80vw,440px)] items-center justify-center rounded-full bg-white/80 shadow-[0_10px_30px_rgba(227,15,34,.10)]">
        <div data-s="dash" className="absolute inset-2 rounded-full border-[3px] border-dashed border-[#e30f22]/35" />
      </div>
      <div aria-hidden className="absolute left-1/2 top-1/2">
        {BITS.map((c, i) => <span key={i} data-s="bit" className={`absolute -ml-1.5 -mt-1.5 block h-3 ${i % 3 ? "w-3 rounded-full" : "w-2 rounded-sm"}`} style={{ background: c, opacity: 0 }} />)}
      </div>
      <div data-s="logo3d" className="relative w-[min(70vw,360px)]">
        <Image src="/brand/crsp-logo.png" alt="CRSP" width={720} height={337} priority sizes="(max-width: 520px) 70vw, 360px"
          className="h-auto w-full select-none" style={{ filter: "drop-shadow(0 3px 0 #a80b19) drop-shadow(0 6px 0 #7d0812) drop-shadow(0 14px 10px rgba(80,0,0,.18))" }} />
        <div data-s="shine" aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden"
          style={{ WebkitMaskImage: "url(/brand/crsp-logo.png)", maskImage: "url(/brand/crsp-logo.png)", WebkitMaskSize: "100% 100%", maskSize: "100% 100%" }}>
          <div data-s="shine-bar" className="absolute inset-y-0 left-0 w-1/3 -translate-x-full" style={{ background: "linear-gradient(105deg, transparent 20%, rgba(255,255,255,.85) 50%, transparent 80%)" }} />
        </div>
      </div>
      <div data-s="fade" className="relative mt-8 flex flex-col items-center">
        <p className="flex gap-2 text-2xl font-black tracking-tight [perspective:500px] sm:text-3xl" aria-label={TAGLINE}>
          {WORDS.map(([w, c]) => <span key={w} data-s="word" aria-hidden className="inline-block" style={{ color: c }}>{w}</span>)}
        </p>
        <p data-s="place" className="mt-2 text-xs font-bold uppercase tracking-[0.25em] text-[#e30f22]">Watta Khail Chowk · Mianwali</p>
      </div>
      </div>
    </div>
  );
}
