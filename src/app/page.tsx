import type { Metadata } from "next";
import { deliveryConfig, loadPublicMenu, websiteOrderStatus, popularItemIds } from "@/lib/queries/menu";
import { SiteHome } from "@/components/site/site-home";
import { redirect } from "next/navigation";
import { getSession, getTerminalClaims } from "@/lib/auth/session";

export const revalidate = 0; // Dynamic for real-time menu availability

/** The public website is the shop's own page, not the till: its own name in the browser tab, Google and link previews. */
export const metadata: Metadata = {
  title: "CRSP | Saudi Style Injected Broast, Burgers & Wings · Watta Khail Chowk, Mianwali",
  description: "Order CRSP online: Saudi style injected broast, smash burgers, wraps and wings. Order ahead for pickup or get delivery in Mianwali.",
  applicationName: "CRSP",
  openGraph: { title: "CRSP · Watta Khail Chowk, Mianwali", description: "Saudi style injected broast, burgers, wraps and wings. Order ahead, skip the wait.", siteName: "CRSP", type: "website", url: "https://www.crspofficial.com", images: ["/site/hero-broast.jpg"] },
  appleWebApp: { title: "CRSP" },
  manifest: "/site.webmanifest", // the till keeps "CRSP POS"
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
  const [menu, status, delivery, popular] = await Promise.all([loadPublicMenu(), websiteOrderStatus(), deliveryConfig(), popularItemIds().catch(() => [])]);

  return <SiteHome popular={popular} menu={menu} orders={status} delivery={{ lat: delivery.lat, lng: delivery.lng, extraPerKm: delivery.extraPerKm }} />;
}
