import type { MetadataRoute } from "next";

/** Only the public website is for search engines; the till, admin and APIs are not. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/admin", "/order", "/orders", "/pin", "/start", "/terminal", "/login", "/kds", "/rider", "/display", "/api", "/print-test", "/forbidden"] },
    sitemap: "https://www.crspofficial.com/sitemap.xml",
  };
}
