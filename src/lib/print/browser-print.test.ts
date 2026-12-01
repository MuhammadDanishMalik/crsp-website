import { describe, expect, it } from "vitest";
import { buildSlipDocs } from "./browser-print";
import type { ReceiptData } from "@/lib/queries/receipt";

const base: ReceiptData = {
  business: { name: "CRSP", ntn: null, header: "", footer: "Thank you", footerUr: "" }, branch: { name: "Watta Khail Chowk", address: "Mianwali", phone: "0309 0135353" },
  orderNo: "012", type: "delivery", tableNo: null, cashier: "", terminal: "POS-1", createdAt: "2026-11-11T10:00:00.000Z",
  customer: { name: "Ali Khan", phone: "03001234567" }, deliveryAddress: "House 5, Street 2, Mianwali",
  lines: [{ name: "CRSP (Zinger)", qty: 2, unit: 45000, total: 90000, mods: ["Spicy"], note: null }],
  subtotal: 90000, discount: 0, serviceCharge: 0, deliveryCharge: 0, taxLines: [], total: 90000,
  payments: [{ method: "cash", amount: 90000, tendered: null, change: null, status: "pending", reference: null }], taxInvoiceNo: null, qr: null, taxPending: false,
};

describe("delivery slips", () => {
  it("a delivery sale prints the kitchen and customer slips only (rider slip switched off)", async () => {
    const docs = await buildSlipDocs(base);
    expect(docs).toHaveLength(2);
    expect(docs[0]).toContain("KITCHEN ORDER");
    expect(docs[1]).toContain("Order #012");
    expect(docs.join("")).not.toContain("RIDER SLIP");
  });
  it("the rider slip still works when asked for", async () => {
    const docs = await buildSlipDocs(base, { rider: true });
    expect(docs[2]).toContain("RIDER SLIP");
    expect(docs[2]).toContain("COLLECT CASH");
  });
  it("a reprint (customer only) prints one slip", async () => {
    expect(await buildSlipDocs(base, { kitchen: false })).toHaveLength(1);
  });
});
