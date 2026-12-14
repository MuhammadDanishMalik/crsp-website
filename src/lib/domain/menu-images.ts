import type { PosItem } from "@/lib/queries/menu";

/** Clean photo of a deal from the menu card (Deal 1–9). */
export const dealImage = (name: string) => { const m = /^deal\s*(\d+)/i.exec(name); return m && Number(m[1]) <= 9 ? `/deals/deal-${m[1]}.jpg` : null; };
// Drink photos the shop sent (small 256 px files in public/drinks).
const DRINKS: [RegExp, string][] = [[/mirinda/i, "mirinda-citrus"], [/water/i, "mineral-water"], [/\bcan\b/i, "can-250"], [/1\.5\s*l/i, "bottle-1500"], [/\b1\s*l\b/i, "bottle-1000"], [/350\s*ml/i, "bottle-350"]];
const drinkImage = (name: string) => { const d = DRINKS.find(([re]) => re.test(name)); return d ? `/drinks/${d[1]}.webp` : null; };
// Burger photos the shop sent (480 px files in public/burgers). Exact names: "Beef Smash" must not match the other smash burgers.
const BURGERS: [RegExp, string][] = [[/^beef smash$/i, "beef-smash"], [/^rallish burger/i, "rallish-grill"]];
const burgerImage = (name: string) => { const b = BURGERS.find(([re]) => re.test(name.trim())); return b ? `/burgers/${b[1]}.webp` : null; };
// Dish photos the website banner already uses.
const DISHES: [RegExp, string][] = [[/injected broast \(quarter\)/i, "quarter-broast"], [/buffalo wings/i, "hot-buffalo-wings"], [/oklahoma/i, "beef-oklahoma"], [/chicken strips/i, "chicken-strips-1"]];
/** The Android app also shows the dish photos the website keeps for its banner. */
export const appImageOf = (i: PosItem) => { const d = DISHES.find(([re]) => re.test(i.name)); return d ? `/site/${d[1]}.jpg` : imageOf(i); };
/** Deal, burger and drink photos; other items show no picture. */
export const imageOf = (i: PosItem) => dealImage(i.name) ?? burgerImage(i.name) ?? drinkImage(i.name);
