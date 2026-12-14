"use client";
import Image from "next/image";
import { useEffect, useRef } from "react";

/**
 * Website opening screen (about 2.5 s, once per visit): the CRSP logo turns in in 3D, a shine runs over it, then the
 * screen slides up. Server-rendered so it covers the page from the first paint. Never blocks the site: tap to skip,
 * reduced-motion users get a short fade, and if script never runs a CSS timer hides it after 4 s.
 * GSAP is loaded only here (website home), never on the till screens.
 */
export const SPLASH_SEEN = "crsp.splash.seen";
/** Runs before the page paints: a visitor who already saw it this visit goes straight to the menu. */
export const SPLASH_SCRIPT = `try{if(sessionStorage.getItem("${SPLASH_SEEN}"))document.documentElement.classList.add("crsp-splash-seen")}catch(e){}`;

const TAGLINE = "Crispy. Fresh. Hot.";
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

    void import("gsap").then(({ gsap }) => {
      if (cancelled) return;
      el.style.animation = "none"; // the script runs: the CSS safety timers are not needed
      const stage = el.querySelector<HTMLElement>("[data-s=stage]");
      gsap.set(q("[data-s=logo3d]"), { transformPerspective: 900, transformOrigin: "50% 50%" });
      const t = gsap.timeline({ defaults: { ease: "power3.out" }, onComplete: done });
      t.from(q("[data-s=band-top]"), { xPercent: -100, duration: 0.6 }, 0)
        .from(q("[data-s=band-bottom]"), { xPercent: 100, duration: 0.6 }, 0)
        .from(q("[data-s=ring]"), { scale: 0.2, opacity: 0, duration: 0.8, ease: "expo.out" }, 0.1)
        .from(q("[data-s=logo3d]"), { rotationY: -110, rotationX: 28, z: -500, scale: 0.35, opacity: 0, duration: 1, ease: "back.out(1.5)" }, 0.15)
        .to(q("[data-s=logo3d]"), { rotationY: 14, rotationX: -8, duration: 0.45, ease: "sine.inOut", yoyo: true, repeat: 1 }, 1.05)
        .fromTo(q("[data-s=shine]"), { backgroundPosition: "150% 0" }, { backgroundPosition: "-50% 0", duration: 0.75, ease: "power2.inOut" }, 1.05)
        .from(q("[data-s=char]"), { y: 18, opacity: 0, rotationX: -90, duration: 0.45, stagger: 0.035 }, 0.75)
        .from(q("[data-s=place]"), { opacity: 0, y: 8, duration: 0.4 }, 1.1)
        .fromTo(q("[data-s=bar]"), { scaleX: 0 }, { scaleX: 1, duration: 1.9, ease: "power1.inOut" }, 0.1)
        .to(q("[data-s=logo3d]"), { scale: 1.12, opacity: 0, z: 200, duration: 0.4, ease: "power2.in" }, 2.05)
        .to(q("[data-s=fade]"), { opacity: 0, duration: 0.3 }, 2.05)
        .to(el, { yPercent: -100, duration: 0.55, ease: "power3.inOut" }, 2.2);
      tl.current = t;
      if (stage) { stage.style.animation = "none"; stage.style.visibility = "visible"; } // shown only now, already at the start positions
    }).catch(done);
    return () => { cancelled = true; tl.current?.kill(); html.style.overflow = ""; };
  }, []);

  const skip = () => { if (tl.current) tl.current.timeScale(5); else if (root.current) root.current.style.display = "none"; document.documentElement.style.overflow = ""; };

  return (
    <div ref={root} id="crsp-splash" role="presentation" onClick={skip}
      className="fixed inset-0 z-[100] cursor-pointer overflow-hidden bg-[#fbf5ea] [.crsp-splash-seen_&]:hidden"
      style={{ animation: "crsp-splash-safety 0s linear 4s forwards" }}>
      <style>{`@keyframes crsp-splash-safety{to{visibility:hidden;pointer-events:none}}@keyframes crsp-splash-show{to{visibility:visible}}`}</style>
      {/* hidden until GSAP has put everything at its start position (no jump); shown anyway after 1.2 s without script */}
      <div data-s="stage" className="absolute inset-0 flex flex-col items-center justify-center" style={{ visibility: "hidden", animation: "crsp-splash-show 0s linear 1.2s forwards" }}>
      <div data-s="band-top" className="absolute inset-x-0 top-[9%] h-14" style={{ background: CHECKER }} />
      <div data-s="band-bottom" className="absolute inset-x-0 bottom-[9%] h-14" style={{ background: CHECKER, backgroundPosition: "14px 0" }} />
      <div data-s="ring" className="absolute h-[min(78vw,420px)] w-[min(78vw,420px)] rounded-full border-[10px] border-[#e30f22]/10 bg-white/70" />
      <div data-s="logo3d" className="relative w-[min(70vw,360px)]">
        <Image src="/brand/crsp-logo.png" alt="CRSP" width={720} height={337} priority sizes="(max-width: 520px) 70vw, 360px"
          className="h-auto w-full select-none" style={{ filter: "drop-shadow(0 3px 0 #a80b19) drop-shadow(0 6px 0 #7d0812) drop-shadow(0 14px 10px rgba(80,0,0,.18))" }} />
        <div data-s="shine" aria-hidden className="pointer-events-none absolute inset-0"
          style={{ WebkitMaskImage: "url(/brand/crsp-logo.png)", maskImage: "url(/brand/crsp-logo.png)", WebkitMaskSize: "100% 100%", maskSize: "100% 100%", background: "linear-gradient(105deg, transparent 40%, rgba(255,255,255,.85) 50%, transparent 60%) 150% 0 / 250% 100% no-repeat" }} />
      </div>
      <div data-s="fade" className="relative mt-8 flex flex-col items-center">
        <p className="flex text-2xl font-black tracking-tight text-zinc-900 [perspective:400px] sm:text-3xl" aria-label={TAGLINE}>
          {[...TAGLINE].map((c, i) => <span key={i} data-s="char" aria-hidden className="inline-block whitespace-pre">{c}</span>)}
        </p>
        <p data-s="place" className="mt-2 text-xs font-bold uppercase tracking-[0.25em] text-[#e30f22]">Watta Khail Chowk · Mianwali</p>
        <div className="mt-6 h-1.5 w-40 overflow-hidden rounded-full bg-zinc-200"><div data-s="bar" className="h-full origin-left rounded-full bg-[#e30f22]" /></div>
      </div>
      </div>
    </div>
  );
}
