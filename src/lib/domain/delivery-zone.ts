/**
 * Website delivery area. The distance is the straight line from the shop to the customer's shared location.
 *   up to 5 km  : no distance charge (the order-value rule applies: Rs 100 under Rs 1000, free from Rs 1000)
 *   5 to 10 km  : the same, PLUS an extra charge for every started km beyond 5
 *   over 10 km  : not delivered
 */
export const FREE_RADIUS_KM = 5;
export const MAX_RADIUS_KM = 10;
export const DEFAULT_EXTRA_PER_KM = 3_000; // paisa (Rs 30), changeable in Admin → Settings
/** Used until the owner presses "Set shop location" in Settings: the centre of Mianwali. */
export const DEFAULT_SHOP = { lat: 32.5794, lng: 71.5353 };

export type DeliveryConfig = { lat: number; lng: number; extraPerKm: number; confirmed: boolean };

/** Straight-line distance in km between two points (haversine). */
export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export type DeliveryQuote = { km: number; zone: "free" | "extra" | "outside"; extraKm: number; extra: number };

/** What the distance adds to the delivery charge (paisa). */
export function quoteDelivery(km: number, extraPerKm: number): DeliveryQuote {
  const rounded = Math.round(km * 10) / 10;
  if (rounded > MAX_RADIUS_KM) return { km: rounded, zone: "outside", extraKm: 0, extra: 0 };
  if (rounded <= FREE_RADIUS_KM) return { km: rounded, zone: "free", extraKm: 0, extra: 0 };
  const extraKm = Math.ceil(rounded - FREE_RADIUS_KM);
  return { km: rounded, zone: "extra", extraKm, extra: extraKm * extraPerKm };
}
