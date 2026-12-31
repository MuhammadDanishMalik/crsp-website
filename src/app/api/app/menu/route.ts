import { handle } from "@/lib/app-api/http";
import { deliveryConfig, loadPublicMenu, popularItemIds, websiteOrderStatus } from "@/lib/queries/menu";
import { appImageOf } from "@/lib/domain/menu-images";
import { SHOP_PHONE } from "@/lib/domain/contact";

export const dynamic = "force-dynamic";

/** Everything the app's home screen needs, in one request. Prices are in paisa. */
export const GET = handle(async () => {
  const [menu, status, delivery, popular] = await Promise.all([loadPublicMenu(), websiteOrderStatus(), deliveryConfig(), popularItemIds().catch((): string[] => [])]);
  const branch = menu.branches[0];
  return {
    shop: { open: status.open, message: status.message, hours: status.hours, phone: SHOP_PHONE, address: branch?.address ?? "", lat: delivery.lat, lng: delivery.lng },
    categories: menu.categories.map((c) => ({ id: c.id, name: c.name })),
    items: menu.items.map((i) => ({
      id: i.id, categoryId: i.categoryId, name: i.name, description: i.description ?? "", price: i.price, available: i.available,
      image: (i.image?.startsWith("emoji:") ? appImageOf(i) ?? i.image : i.image || appImageOf(i)) ?? "", // a path, or "emoji:x"
      popular: popular.includes(i.id),
      groups: i.groups.map((g) => ({ id: g.id, name: g.name, min: g.min, max: g.max, options: g.modifiers.map((m) => ({ id: m.id, name: m.name, priceDelta: m.priceDelta, isDefault: m.isDefault })) })),
    })),
    // Sample content until the shop has real app offers (the app labels it "Sample").
    offers: [
      { title: "Birthday treat", text: "A surprise from CRSP in your birthday week.", sample: true },
      { title: "Order ahead", text: "Choose pickup and skip the wait at the counter.", sample: false },
    ],
  };
});
