import { describe, expect, it } from "vitest";
import { changeOf, compareVisual, profitVisual, salesVisual } from "./visuals";

const dash = (o: object) => ({ from: "2026-12-08", to: "2026-12-14", days: 7, sales: 200_00, orders: 4, aov: 50_00, prevSales: 100_00, prevOrders: 4, daily: [{ label: "08/12", sales: 90_00 }, { label: "09/12", sales: 110_00 }], hours: [], top: [{ name: "Zinger", qty: 5, revenue: 1 }], ...o });
describe("assistant cards", () => {
  it("compares with the period before", () => {
    const v = salesVisual(dash({}), "2026-12-30");
    expect(v.tiles[0]).toMatchObject({ value: "Rs 200", change: 100, note: "was Rs 100", good: "up" }); expect(v.charts).toHaveLength(2); expect(v.note).toBeUndefined();
  });
  it("shows no change when there is nothing before, and says when today is unfinished", () => {
    const v = salesVisual(dash({ prevSales: 0, prevOrders: 0 }), "2026-12-14");
    expect(v.tiles[0].change).toBeUndefined(); expect(v.against).toBeUndefined(); expect(v.note).toMatch(/not over/); expect(changeOf(5, 0)).toBeUndefined();
  });
  it("puts two periods side by side and says when their lengths differ", () => {
    const v = compareVisual(dash({}), dash({ from: "2026-12-01", to: "2026-12-03", days: 3, daily: [{ label: "01/12", sales: 50_00 }] }), null, null, "2026-12-30");
    expect(v.charts[0].points).toEqual([{ label: "Day 1", a: 90_00, b: 50_00 }, { label: "Day 2", a: 110_00, b: 0 }]); expect(v.note).toBe("7 days against 3 days.");
  });
  it("a loss before gives no misleading percent", () => {
    const p = (net: number) => ({ orders: 1, revenue: 1, foodCost: 0, expenseTotal: 0, net });
    expect(profitVisual("2026-12-01", "2026-12-01", p(500), p(-100), null, "2026-12-30").tiles[3].change).toBeUndefined();
  });
});
describe("the PDF file", () => {
  it("points to every part at its real place", async () => {
    const { pdfOf } = await import("../../app/(admin)/admin/assistant/pdf");
    const page = { jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), w: 1240, h: 1754 }, text = new TextDecoder("latin1").decode(pdfOf([page, page]));
    const xref = Number(/startxref\n(\d+)/.exec(text)![1]), places = [...text.slice(xref).matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]));
    expect(places).toHaveLength(8); places.forEach((p, i) => expect(text.slice(p).startsWith(`${i + 1} 0 obj`)).toBe(true)); expect(text).toContain("/Count 2");
  });
});
