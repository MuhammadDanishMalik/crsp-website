import { describe, expect, it } from "vitest";
import { describeStep, foundIn, previewOf, splitNext } from "./steps";

describe("assistant steps", () => {
  it("names the place, the period and links to it", () => {
    expect(describeStep("1", "report", '{"key":"item-sales","from":"2026-12-01","to":"2026-12-05"}')).toMatchObject({ label: "Reports", detail: "Item sales · 1 Dec – 5 Dec", href: "/admin/reports?from=2026-12-01&to=2026-12-05&report=item-sales" });
    expect(describeStep("1", "stock_history", '{"ingredient":"Chicken"}').detail).toBe("Chicken");
    expect(describeStep("1", "profit", "{broken").label).toMatch(/profit/);
  });
  it("takes the next questions off the answer", () => {
    expect(splitNext("Sale achi rahi.\n\nNEXT: Kal kaisa tha? | Kaunsa item zyada bika? | Munafa?")).toEqual({ reply: "Sale achi rahi.", next: ["Kal kaisa tha?", "Kaunsa item zyada bika?", "Munafa?"] });
    expect(splitNext("आज 5 ऑर्डर।\n**NEXT:**\n- कल कैसा था?\n- कौन सा आइटम?").next).toEqual(["कल कैसा था?", "कौन सा आइटम?"]);
    expect(splitNext("**Theek** hai.\n**NEXT:** 29 Dec ko kya bika? | 1. Munafa kitna tha?")).toEqual({ reply: "**Theek** hai.", next: ["29 Dec ko kya bika?", "Munafa kitna tha?"] });
    expect(splitNext("What comes next: rest")).toEqual({ reply: "What comes next: rest", next: [] });
  });
  it("says what was found", () => { expect(foundIn(previewOf([{ a: 1 }, { a: 2 }]), undefined)).toBe("2 records"); expect(foundIn(undefined, undefined)).toBe("Nothing recorded"); });
  it("shows a few figures and rows, never everything", () => {
    const p = previewOf({ from: "x", netProfit: "Rs 5", daily: Array.from({ length: 9 }, (_, i) => ({ date: `d${i}`, orders: i })) })!;
    expect(p.facts).toEqual([["Net profit", "Rs 5"]]); expect(p.columns).toEqual(["Date", "Orders"]); expect(p.rows).toHaveLength(4); expect(p.more).toBe(5);
    expect(previewOf([])).toBeUndefined();
  });
});
