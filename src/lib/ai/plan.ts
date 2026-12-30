import type { Session } from "@/lib/auth/session";
import { foodCostPct } from "@/lib/domain/inventory";
import { loadRecipes } from "@/lib/queries/inventory";
import { rupees, type Plan, type Visual } from "./visuals";

export type PlanItem = { id: string; name: string; price: number };
export type Draft = { title: string; goal: string; when?: string; offers: { name: string; price: number; items: { item: PlanItem; qty: number }[] }[]; steps: Plan["steps"]; checks: string[] };

/** A plan the AI thought out, with the money of every offer worked out here: from the menu and the recipes, never by the AI. */
export async function planOf(session: Session, d: Draft): Promise<{ visual: Visual; careful: string[] }> {
  const recipes = d.offers.length && session.can("inventory.recipes") ? await loadRecipes(session.branchId) : [], careful: string[] = [];
  const offers = d.offers.map((o) => {
    const price = Math.round(o.price * 100), apart = o.items.reduce((t, x) => t + x.item.price * x.qty, 0), saves = apart - price;
    const costs = o.items.map((x) => { const r = recipes.find((r) => r.name === x.item.name); return r?.lines.length ? r.cost * x.qty : null; });
    const cost = costs.length && costs.every((c) => c !== null) ? costs.reduce((t: number, c) => t + c!, 0) : undefined, off = apart ? Math.round((saves / apart) * 100) : 0;
    if (saves <= 0) careful.push(`${o.name}: at ${rupees(price)} it is not cheaper than buying the items apart (${rupees(apart)}). Nobody would take it: choose a lower price or other items.`);
    if (off > 30) careful.push(`${o.name}: ${off}% off the menu prices is a very big discount. Choose a higher price or fewer items, unless they asked for this price.`);
    if (cost !== undefined && cost >= price) careful.push(`${o.name}: the food alone costs more than the price. Never suggest this.`);
    else if (cost !== undefined && foodCostPct(cost, price) > 50) careful.push(`${o.name}: food is ${foodCostPct(cost, price)}% of the price, little is left for gas, salaries and rent.`);
    if (cost === undefined && recipes.length) careful.push(`${o.name}: food cost is not known, a recipe is missing.`);
    return { name: o.name, price, apart, saves, off, cost, left: cost === undefined ? undefined : price - cost, foodPct: cost === undefined ? undefined : foodCostPct(cost, price), items: o.items.map((x) => ({ name: x.item.name, qty: x.qty, price: x.item.price * x.qty })) };
  });
  const plan: Plan = { goal: d.goal, when: d.when, offers, steps: d.steps, checks: d.checks };
  return { careful, visual: { title: d.title, period: d.when ?? "", href: offers.length ? "/admin/menu" : "", tiles: [], charts: [], plan, note: offers.length ? "Prices and food cost come from your menu and recipes" : undefined } };
}
