import "server-only";
import { inArray } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import type { Change } from "./proposals";

/** Where an approved change landed: which page, and the names to point at there. For the replay in the chat and the glow on the page. */
export type Touched = { page: string; label: string; did: "added" | "changed" | "removed"; names: string[]; image?: string };
const at = (page: string, label: string, did: Touched["did"], names: string[]): Touched => ({ page: `/admin/${page}`, label, did, names: [...new Set(names)].slice(0, 40) });

export async function touched(c: Change): Promise<Touched | null> {
  const db = await getDb();
  const items = async (ids: string[]) => (await db.select({ n: s.menuItems.name }).from(s.menuItems).where(inArray(s.menuItems.id, ids))).map((x) => x.n);
  const stock = async (ids: string[]) => (await db.select({ n: s.ingredients.name }).from(s.ingredients).where(inArray(s.ingredients.id, ids))).map((x) => x.n);
  switch (c.kind) {
    case "menu_item": return at("menu", "Menu", "added", [c.name]);
    case "menu_category": return at("menu", "Menu", "added", [c.name]);
    case "menu_show": return at("menu", "Menu", c.show ? "added" : "removed", await items(c.itemIds));
    case "menu_sold_out": return at("menu", "Menu", "changed", await items(c.itemIds));
    case "menu_price": case "menu_edit": return at("menu", "Menu", "changed", await items([c.itemId]));
    case "recipe": return at("recipes", "Recipes", "changed", await items(c.items.map((i) => i.itemId)));
    case "sadqa_percent": return at("sadqa", "Daily Sadqa", "changed", await items(c.itemIds));
    case "sadqa_given": return at("sadqa", "Daily Sadqa", "added", c.note ? [c.note] : []);
    case "opening_stock": case "stock_count": case "cost_price": return at("inventory", "Inventory", "changed", await stock(c.lines.map((l) => l.ingredientId)));
    case "wastage": return at("inventory", "Inventory", "changed", await stock([c.ingredientId]));
    case "ingredient": return at("inventory", "Inventory", "added", [c.name]);
    case "purchase": return at("purchasing", "Purchasing", "added", [c.supplierName]);
    case "supplier_payment": return at("purchasing", "Purchasing", "changed", []);
    case "expense": return at("expenses", "Expenses", "added", c.description ? [c.description] : []);
    case "website_photo": return { page: "/", label: "Website", did: "changed", names: await items([c.itemId]), image: c.file ? `/api/photo/${c.file}` : undefined };
    case "website_popular": return { page: "/", label: "Website", did: "changed", names: await items(c.itemIds) };
    case "website_orders": return at("settings", "Settings", "changed", ["Website orders"]);
    case "order_cancel": { const [o] = await db.select({ n: s.orders.orderNo }).from(s.orders).where(inArray(s.orders.id, [c.orderId])); return at("orders", "Orders Record", "changed", o ? [o.n, `#${o.n}`] : []); }
    case "remove_dummy": { const [page, label] = ({ order: ["orders", "Orders Record"], expense: ["expenses", "Expenses"], supplier: ["purchasing", "Purchasing"], ingredient: ["inventory", "Inventory"], "menu item": ["menu", "Menu"] } as const)[c.items[0].what]; return at(page, label, "removed", c.items.map((x) => x.name)); }
    default: return null;
  }
}
