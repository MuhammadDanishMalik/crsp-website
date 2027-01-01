import type { PosItem } from "@/lib/queries/menu";

type Named = Pick<PosItem, "name"> & { image?: string | null };
/** A photo the owner put on this item himself (a path; "emoji:x" is not a photo). */
export const ownPhoto = (i: Named) => (i.image?.startsWith("/") ? i.image : null);
/** Clean photo of a deal from the menu card (Deal 1–8 and Kid's Deal 9). New folder, so phones never show an old cached card. */
export const dealImage = (name: string) => { const m = /^(?:kid'?s\s+)?deal\s*(\d+)/i.exec(name.trim()); return m && Number(m[1]) <= 9 ? `/deals/v2/deal-${m[1]}.jpg` : null; };
// Drink photos the shop sent (small 256 px files in public/drinks).
const DRINKS: [RegExp, string][] = [[/mirinda/i, "mirinda-citrus"], [/water/i, "mineral-water"], [/\bcan\b/i, "can-250"], [/1\.5\s*l/i, "bottle-1500"], [/\b1\s*l\b/i, "bottle-1000"], [/350\s*ml/i, "bottle-350"]];
const drinkImage = (name: string) => { const d = DRINKS.find(([re]) => re.test(name)); return d ? `/drinks/${d[1]}.webp` : null; };
// Burger photos the shop sent (480 px files in public/burgers). Exact names: "Beef Smash" must not match the other smash burgers.
const BURGERS: [RegExp, string][] = [[/^beef smash$/i, "beef-smash"], [/^rallish burger/i, "rallish-grill"]];
const burgerImage = (name: string) => { const b = BURGERS.find(([re]) => re.test(name.trim())); return b ? `/burgers/${b[1]}.webp` : null; };
// Dish photos the website banner already uses.
const DISHES: [RegExp, string][] = [[/injected broast \(quarter\)/i, "quarter-broast"], [/buffalo wings/i, "hot-buffalo-wings"], [/oklahoma/i, "beef-oklahoma"], [/chicken strips/i, "chicken-strips-1"]];
/** The Android app also shows the dish photos the website keeps for its banner. */
export const appImageOf = (i: Named) => { const d = DISHES.find(([re]) => re.test(i.name)); return d ? `/site/${d[1]}.jpg` : imageOf(i); };
/** Deal, burger and drink photos; other items show no picture. */
export const imageOf = (i: Named) => ownPhoto(i) ?? dealImage(i.name) ?? burgerImage(i.name) ?? drinkImage(i.name);

/** Big enough for the "Popular" cards and the banner. */
export const cardPhoto = (i: Named) => { const d = DISHES.find(([re]) => re.test(i.name)); return ownPhoto(i) ?? dealImage(i.name) ?? (d ? `/site/${d[1]}.jpg` : null); };
export const inBanner = (name: string) => DISHES.some(([re]) => re.test(name));
/** The three "Popular" cards: what the owner chose, then what really sells (deals first), then anything with a photo. */
export function offers<T extends Named & { id: string; available: boolean }>(items: T[], popular: string[], picks: string[]): T[] {
  const find = (ids: string[]) => ids.map((id) => items.find((i) => i.id === id)).filter((i): i is T => !!i && i.available && !!cardPhoto(i));
  const sold = find(popular), list = [...new Set([...find(picks), ...sold.filter((i) => dealImage(i.name)), ...sold.filter((i) => !dealImage(i.name))])];
  for (const i of items) { if (list.length >= 3) break; if (i.available && cardPhoto(i) && !list.some((x) => cardPhoto(x) === cardPhoto(i))) list.push(i); }
  return list.slice(0, 3);
}
