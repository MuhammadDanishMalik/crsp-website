import { describe, expect, it } from "vitest";
import { DEFAULT_SHOP, distanceKm, quoteDelivery } from "./delivery-zone";

describe("delivery zone", () => {
  it("distance is about right (1 degree of latitude is ~111 km)", () => {
    expect(distanceKm({ lat: 32, lng: 71 }, { lat: 33, lng: 71 })).toBeGreaterThan(110);
    expect(distanceKm({ lat: 32, lng: 71 }, { lat: 33, lng: 71 })).toBeLessThan(112);
    expect(distanceKm(DEFAULT_SHOP, DEFAULT_SHOP)).toBe(0);
  });
  it("order-value rule up to 5 km, one flat charge beyond, none above 10 km", () => {
    expect(quoteDelivery(3.2, 20_000)).toEqual({ km: 3.2, zone: "near", charge: null });
    expect(quoteDelivery(5, 20_000)).toMatchObject({ zone: "near", charge: null });
    expect(quoteDelivery(5.1, 20_000)).toMatchObject({ zone: "far", charge: 20_000 });
    expect(quoteDelivery(10, 20_000)).toMatchObject({ zone: "far", charge: 20_000 });
    expect(quoteDelivery(10.2, 20_000)).toMatchObject({ zone: "outside", charge: null });
  });
});
