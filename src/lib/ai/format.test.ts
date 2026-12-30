import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth/session", () => ({}));
import { weekdays } from "./agent";
import { blocks, oneScript, plain } from "./format";

it("knows the weekday of every day around today", () => { expect(weekdays("2026-12-30", 0, 3)).toBe("Wed 2026-12-30, Thu 2026-12-31, Fri 2027-01-01"); });
describe("the shape of an answer", () => {
  it("reads headings, points with their subject, steps and tables", () => {
    expect(blocks("Zinger sab se aage hai.\n\n## Kyun\n- **Zinger:** 412 orders\n- Broast Quarter: 272 orders\n- Bas itna hi.\n1. Deal banayein\n2) Post lagayein\n| Item | Orders |\n|---|---:|\n| Zinger | 412 |")).toEqual([
      { t: "text", text: "Zinger sab se aage hai." }, { t: "head", text: "Kyun" },
      { t: "points", items: [{ lead: "Zinger", text: "412 orders" }, { lead: "Broast Quarter", text: "272 orders" }, { text: "Bas itna hi." }] },
      { t: "steps", items: [{ text: "Deal banayein" }, { text: "Post lagayein" }] }, { t: "table", head: ["Item", "Orders"], rows: [["Zinger", "412"]] },
    ]);
  });
  it("leaves times, plain text and Urdu alone", () => {
    expect(blocks("- 9:30 baje band")).toEqual([{ t: "points", items: [{ text: "9:30 baje band" }] }]);
    expect(blocks("آج 5 آرڈر ہوئے۔")).toEqual([{ t: "text", text: "آج 5 آرڈر ہوئے۔" }]);
  });
  it("is free of marks in the PDF", () => { expect(plain("## A\n- **B:** c\n| x | y |\n|-|-|\n| 1 | 2 |")).toBe("A\n• B: c\nx  ·  y\n1  ·  2"); });
});

it("spells a stray Hindi word in Roman, and leaves a Hindi or Urdu answer alone", () => {
  expect(oneScript("Aakhri 7 din ki औसत Rs 86,785 roz rahi, aur ki औsat bhi.")).toBe("Aakhri 7 din ki ausat Rs 86,785 roz rahi, aur ki ausat bhi.");
  expect(oneScript("Roz ki sale ka हिसाब theek hai, magar बाक़ी kharcha record mein nahi hai.")).toBe("Roz ki sale ka hisab theek hai, magar baqi kharcha record mein nahi hai.");
  for (const t of ["आज की सेल Rs 90,000 रही", "آج کی سیل 90,000 رہی", "No change: café"]) expect(oneScript(t)).toBe(t);
});
