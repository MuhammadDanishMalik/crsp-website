import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
vi.mock("next/font/google", () => ({ Poppins: () => ({ className: "" }) }));
vi.mock("next/image", () => ({ default: () => null }));
vi.mock("@/lib/actions/website-payment", () => ({ uploadPaymentProof: vi.fn() }));
vi.mock("@/lib/actions/website-lookup", () => ({ lookupWebsitePhone: vi.fn() }));

import { OrderConfirmation, type Shown } from "@/components/site/order-confirmation";
import { SiteHome } from "@/components/site/site-home";
import type { Receipt } from "./guest-order";

const receipt: Receipt = {
  orderNo: "CR0042", state: "new", cancelled: false, done: false, pickup: false, createdAt: "2027-01-02T10:00:00Z", payment: "cod", paid: false, paidBy: null,
  items: [{ name: "Zinger Burger", qty: 2, total: 104_000, mods: ["Spicy"] }], subtotal: 104_000, discount: 0, delivery: 0, total: 104_000,
};
const page = (more: Partial<Receipt> = {}, order: Partial<Shown> = {}) => renderToStaticMarkup(createElement(OrderConfirmation, {
  order: { id: "x", orderNo: "CR0042", total: 104_000, receipt: { ...receipt, ...more }, ...order }, onClose: () => {}, rateUrl: "https://example.test",
}));

describe("the confirmation the customer reads", () => {
  it("received, cash on delivery: number, summary, not paid, next steps", () => {
    const html = page();
    for (const text of ["Order received", "CR0042", "Your order is pending confirmation", "15 to 20 minutes", "Zinger Burger", "Spicy", "Rs 1,040 · cash on delivery", "Not paid yet", "What happens next", "No need to order again"]) expect(html).toContain(text);
    expect(html).not.toMatch(/Rs 1,040 paid/);
    expect(html).toContain('role="dialog"');
  });
  it("money sent but not checked is never called paid", () => {
    const html = page({ payment: "checking", paidBy: "UBL Bank" });
    expect(html).toContain("being checked");
    expect(html).toContain("not confirmed yet");
    expect(html).not.toContain("paid by UBL Bank");
    expect(page({ payment: "confirmed", paid: true, paidBy: "UBL Bank" })).toContain("Rs 1,040 paid by UBL Bank");
  });
  it.each([
    ["rejected", { state: "rejected" as const }, "Order not accepted"],
    ["cancelled", { state: "accepted" as const, cancelled: true }, "Order cancelled"],
  ])("%s is not dressed up as a success", (_, more, title) => {
    const html = page(more);
    expect(html).toContain(title);
    expect(html).toContain("Nothing to pay");
    for (const happy of ["Order received", "thankyou.png", "Rate us on Google", "cash on delivery"]) expect(html).not.toContain(happy);
  });
  it("follows the order: confirmed, then complete", () => {
    const ok = page({ state: "accepted", delivery: 20_000, total: 124_000 });
    for (const text of ["Your order has been confirmed", 'aria-label="Receipt"', "Rs 200", "Rs 1,240", "We will contact you soon, in about 15 to 20 minutes"]) expect(ok).toContain(text);
    expect(ok).not.toContain("pending confirmation");
    expect(page()).not.toContain("has been confirmed");
    const done = page({ state: "accepted", done: true, paid: true });
    expect(done).toContain("Order complete");
    expect(done).toContain("Rs 1,040 paid");
  });
  it("still shows what was sent when the receipt could not be fetched yet", () => {
    const html = page({}, { receipt: null, basket: { total: 104_000, items: [{ name: "Zinger Burger", qty: 2, mods: [] }] } });
    for (const text of ["Order received", "CR0042", "Zinger Burger", "cash on delivery", "Not paid yet"]) expect(html).toContain(text);
  });
  it("says so when the saved order is not the basket now on screen", () => {
    expect(page({}, { sameBasket: false })).toContain("the order we already received");
  });
  it("the website page still renders", () => {
    const html = renderToStaticMarkup(createElement(SiteHome, { menu: { categories: [], items: [] } as never, popular: [], picks: [], orders: { open: true, message: "", hours: "12 PM", social: {} }, delivery: { lat: 0, lng: 0, farFee: 0 } }));
    expect(html).toContain("Taking orders now");
    expect(html).not.toContain("Order received");
  });
});
