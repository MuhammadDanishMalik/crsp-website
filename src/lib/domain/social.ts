/** The shop's social media pages, shown on the website. Empty ones are not shown. Set in Admin → Settings → Website orders. */
export const SOCIALS = [
  { key: "instagram", name: "Instagram", host: /(^|\.)instagram\.com$/ },
  { key: "facebook", name: "Facebook", host: /(^|\.)(facebook\.com|fb\.com|fb\.me)$/ },
  { key: "tiktok", name: "TikTok", host: /(^|\.)tiktok\.com$/ },
  { key: "youtube", name: "YouTube", host: /(^|\.)(youtube\.com|youtu\.be)$/ },
] as const;
export type SocialKey = (typeof SOCIALS)[number]["key"];
export type SocialLinks = Partial<Record<SocialKey, string>>;

/** Accepts a pasted link (with or without https://). Returns "" for empty, null when it is not a link of that network. */
export function cleanSocialLink(key: SocialKey, value: string): string | null {
  const v = value.trim();
  if (!v) return "";
  try {
    const u = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`);
    const net = SOCIALS.find((x) => x.key === key)!;
    if (!net.host.test(u.hostname.toLowerCase()) || u.pathname.length < 2) return null;
    u.protocol = "https:";
    return u.toString();
  } catch { return null; }
}
