/** Delivery charge rule: Rs 100 on a delivery order BELOW Rs 1000 (before discounts), free from Rs 1000. The cashier can change or remove it on any order. */
export const DELIVERY_FEE = 10_000; // paisa
export const DELIVERY_FREE_FROM = 100_000; // paisa: orders from this amount pay no delivery charge
export const DELIVERY_MAX = 50_000; // the most that can be typed: Rs 500

/** The charge that applies by itself. `override` (paisa) is what the cashier typed, null/undefined means "use the rule". */
export function deliveryChargeFor(orderType: string, subtotal: number, override?: number | null): number {
  if (orderType !== "delivery") return 0;
  if (override != null) return Math.min(Math.max(0, Math.round(override)), DELIVERY_MAX);
  return subtotal > 0 && subtotal < DELIVERY_FREE_FROM ? DELIVERY_FEE : 0;
}
