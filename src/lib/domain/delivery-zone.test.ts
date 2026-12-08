import { describe, expect, it } from "vitest";
import { DEFAULT_SHOP, distanceKm, quoteDelivery } from "./delivery-zone";

describe("delivery zone", () => {
  it("distance is about right (1 degree of latitude is ~111 km)", () => {
    expect(distanceKm({ lat: 32, lng: 71 }, { lat: 33, lng: 71 })).toBeGreaterThan(110);
    expect(distanceKm({ lat: 32, lng: 71 }, { lat: 33, lng: 71 })).toBeLessThan(112);
    expect(distanceKm(DEFAULT_SHOP, DEFAULT_SHOP)).toBe(0);
  });
  it("no extra up to 5 km, Rs 30 per started km beyond, none above 10 km", () => {
    expect(quoteDelivery(3.2, 3000)).toMatchObject({ zone: "free", extra: 0 });
    expect(quoteDelivery(5, 3000)).toMatchObject({ zone: "free", extra: 0 });
    expect(quoteDelivery(5.1, 3000)).toMatchObject({ zone: "extra", extraKm: 1, extra: 3000 });
    expect(quoteDelivery(7.4, 3000)).toMatchObject({ extraKm: 3, extra: 9000 });
    expect(quoteDelivery(10, 3000)).toMatchObject({ zone: "extra", extraKm: 5, extra: 15000 });
    expect(quoteDelivery(10.2, 3000).zone).toBe("outside");
  });
});
