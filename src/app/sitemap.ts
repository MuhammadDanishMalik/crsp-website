import type { MetadataRoute } from "next";

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: "https://www.crspofficial.com/", lastModified: new Date(), changeFrequency: "daily", priority: 1 },
    { url: "https://www.crspofficial.com/privacy", changeFrequency: "yearly", priority: 0.2 },
    { url: "https://www.crspofficial.com/delete-account", changeFrequency: "yearly", priority: 0.1 },
  ];
}
