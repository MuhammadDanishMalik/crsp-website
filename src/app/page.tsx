import type { Metadata } from "next";
import { deliveryConfig, loadPublicMenu, websiteOrderStatus, popularItemIds } from "@/lib/queries/menu";
import { siteLook } from "@/lib/queries/site-look";
import { SiteHome } from "@/components/site/site-home";
import { Splash, SPLASH_SCRIPT } from "@/components/site/splash";
import { redirect } from "next/navigation";
import { getSession, getTerminalClaims } from "@/lib/auth/session";

export const revalidate = 0; // Dynamic for real-time menu availability

/** The public website is the shop's own page, not the till: its own name in the browser tab, Google and link previews. */
export const metadata: Metadata = {
  title: "CRSP Official Website",
  description: "Order CRSP online: Saudi style injected broast, smash burgers, wraps and wings. Home delivery in Mianwali, cash on delivery.",
  applicationName: "CRSP",
  openGraph: { title: "CRSP Official Website", description: "Saudi style injected broast, burgers, wraps and wings. Home delivery in Mianwali.", siteName: "CRSP", type: "website", url: "https://www.crspofficial.com", images: ["/site/hero-broast.jpg"] },
  appleWebApp: { title: "CRSP" },
  manifest: "/site.webmanifest", // the till keeps "CRSP POS"
  robots: { index: true, follow: true },
  alternates: { canonical: "https://www.crspofficial.com/" },
};

export default async function HomePage(props: {
  searchParams?: Promise<{ pos?: string; portal?: string }>;
}) {
  const searchParams = props.searchParams ? await props.searchParams : undefined;
  
  // Optional bypass to launch POS / Staff directly
  if (searchParams?.pos === "1" || searchParams?.portal === "1") {
    const s = await getSession();
    if (!s) redirect((await getTerminalClaims()) ? "/pin" : "/start");
    if (s.kind === "admin") redirect("/admin");
    if (!s.can("order.create") && s.can("kds.view")) redirect("/kds");
    if (!s.can("order.create") && s.can("delivery.view_assigned")) redirect("/rider");
    if (!s.can("order.create")) redirect("/orders");
    redirect("/order");
  }

  // Load public menu from database
  const [menu, status, delivery, popular, look] = await Promise.all([loadPublicMenu(), websiteOrderStatus(), deliveryConfig(), popularItemIds().catch(() => []), siteLook()]);

  return (
    <>
      {/* Tells Google the site name is "CRSP" and what the shop is (shown in search results). */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(SITE_JSON_LD) }} />
      {/* opening screen: once per visit (the script skips it before the first paint for a visitor who has seen it) */}
      <script dangerouslySetInnerHTML={{ __html: SPLASH_SCRIPT }} />
      <Splash />
      <SiteHome popular={popular} picks={look.picks} menu={menu} orders={status} delivery={{ lat: delivery.lat, lng: delivery.lng, extraPerKm: delivery.extraPerKm }} />
    </>
  );
}

const SITE_JSON_LD = [
  { "@context": "https://schema.org", "@type": "WebSite", name: "CRSP Official Website", alternateName: ["CRSP", "CRSP Official"], url: "https://www.crspofficial.com/" },
  {
    "@context": "https://schema.org", "@type": "Restaurant", name: "CRSP", url: "https://www.crspofficial.com/", telephone: "+92 309 0135353",
    servesCuisine: ["Fast food", "Broast", "Burgers"], priceRange: "Rs",
    address: { "@type": "PostalAddress", streetAddress: "Watta Khail Chowk", addressLocality: "Mianwali", addressRegion: "Punjab", addressCountry: "PK" },
    image: "https://www.crspofficial.com/site/hero-broast.jpg",
    sameAs: ["https://www.instagram.com/crsp.official", "https://www.facebook.com/1M17U6Fxu2/", "https://www.tiktok.com/@crsp.official"],
  },
];
