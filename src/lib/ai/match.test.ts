import { describe, expect, it } from "vitest";
import { eachDay, isDay, matchName, matchUnit } from "./match";

const list = [{ id: "1", name: "Chicken Breast" }, { id: "2", name: "Chicken Wings" }, { id: "3", name: "Buns", alt: "بن" }];
describe("assistant name matching", () => {
  it("finds exact names, other-language names and one clear partial match", () => {
    expect(matchName("chicken  breast", list).hit?.id).toBe("1");
    expect(matchName("بن", list).hit?.id).toBe("3");
    expect(matchName("wings", list).hit?.id).toBe("2");
  });
  it("never guesses between two", () => expect(matchName("chicken", list)).toEqual({ hit: null, close: ["Chicken Breast", "Chicken Wings"] }));
  it("knows how people write units", () => {
    const units = [{ id: "a", code: "kg" }, { id: "b", code: "pc" }];
    expect(matchUnit("Kilo", units)?.id).toBe("a"); expect(matchUnit("pieces", units)?.id).toBe("b"); expect(matchUnit("box", units)).toBeUndefined();
  });
  it("checks dates", () => { expect(isDay("2026-02-30")).toBe(false); expect(isDay("2026-12-30")).toBe(true); expect(eachDay("2026-12-30", "2027-01-02")).toHaveLength(4); });
});
