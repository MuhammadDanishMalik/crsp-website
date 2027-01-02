import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
// Nothing here can reach a live service: the database is in memory and every address of one is blanked.
vi.hoisted(() => {
  for (const k of ["DATABASE_URL", "POSTGRES_URL", "SYNC_KEY", "RESEND_API_KEY", "WHATSAPP_TOKEN", "FBR_API_URL", "PRA_API_URL", "CRSP_NO_SEED", "CRSP_DEMO_HISTORY"]) process.env[k] = "";
  process.env.PGLITE_DIR = "memory://";
});
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", () => ({ after: () => {} }));
const staff = vi.hoisted(() => ({ session: null as unknown }));
vi.mock("@/lib/auth/session", () => ({ PermissionError: class extends Error {}, getSession: async () => staff.session, requirePermission: async () => staff.session, readOverride: async () => null }));

import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import { SEED_IDS } from "@/lib/db/seed";
import { DEFAULT_SHOP } from "@/lib/domain/delivery-zone";
import { listWebsiteOrders, decideWebsiteOrder } from "@/lib/actions/website-orders";
import { applyOrderEdit, loadOrderForEdit } from "@/lib/actions/order-items-edit";
import { POST as place } from "@/app/api/website-order/route";
import { POST as status } from "@/app/api/website-order/status/route";
import { createGuestOrders, type Basket, type GuestStore } from "./guest-order";

let item: { id: string; name: string };
let phoneNo = 0;
const basket = (quantity = 1): Basket => ({ items: [{ name: item.name, qty: quantity, mods: [] }], total: 0 });
const body = (quantity = 1, phone = `0300${String(++phoneNo).padStart(7, "0")}`) => ({
  name: "Test Guest", phone, address: "Test House 1, Test Street, Mianwali", lat: DEFAULT_SHOP.lat, lng: DEFAULT_SHOP.lng, payWith: "cod",
  lines: [{ itemId: item.id, quantity, modifierIds: [] as string[] }],
});

/** The browser's network, with the failures a phone on mobile data really has. */
type Fault = "lost-response" | "offline" | "hang" | "bad-gateway" | null;
function network() {
  const net = { fault: null as Fault, statusDown: false, sent: 0 };
  const fetcher = (async (url: string, init: RequestInit) => {
    const isStatus = url.endsWith("/status");
    if (net.fault === "offline" || (isStatus && net.statusDown)) throw new TypeError("Failed to fetch");
    const handler = isStatus ? status : place;
    const request = new Request(`http://test.local${url}`, { method: "POST", headers: init.headers, body: init.body });
    if (!isStatus) {
      net.sent++;
      if (net.fault === "bad-gateway") return new Response("<html>502</html>", { status: 502 });
      if (net.fault === "hang") return new Promise<Response>((_, no) => init.signal!.addEventListener("abort", () => no(new DOMException("timeout", "AbortError"))));
      if (net.fault === "lost-response") { await handler(request); throw new TypeError("Failed to fetch"); } // saved, but the answer never arrives
    }
    return handler(request);
  }) as unknown as typeof fetch;
  return { net, fetcher };
}
const memory = (): GuestStore & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
};
const saved = async () => (await (await getDb()).select().from(s.websiteOrders)).length;

let net: ReturnType<typeof network>["net"], store: ReturnType<typeof memory>, guest: ReturnType<typeof createGuestOrders>, fetcher: typeof fetch;
beforeEach(() => {
  const n = network(); net = n.net; fetcher = n.fetcher; store = memory();
  guest = createGuestOrders({ fetch: fetcher, storage: store, sendTimeoutMs: 400, checkTimeoutMs: 2000 });
});
beforeAll(async () => {
  const db = await getDb();
  const [b] = await db.select().from(s.business).limit(1);
  await db.update(s.business).set({ settings: { ...(b.settings as object), websiteOrdersOpen: true } }).where(eq(s.business.id, b.id));
  const [m] = await db.select().from(s.menuItems).where(eq(s.menuItems.name, "Simple Fries (Large)"));
  item = { id: m.id, name: m.name };
  const [t] = await db.select().from(s.terminals).limit(1);
  staff.session = { staffId: SEED_IDS.staff.owner, name: "O", roleKey: "owner", roleName: "Owner", discountLimitBps: 0, branchId: SEED_IDS.branch, branchName: "Main", terminalId: t.id, terminalName: t.name, kind: "pos", permissions: [], can: () => true };
}, 120_000);

describe("guest website order", () => {
  it("says received only for a saved order, with its number and summary; staff see it", async () => {
    const before = await saved();
    const r = await guest.send(body(2), basket(2));
    expect(r).toMatchObject({ kind: "received", sameBasket: true });
    if (r.kind !== "received") return;
    expect(r.orderNo).toMatch(/^CR\d{4}$/);
    expect(r.receipt).toMatchObject({ orderNo: r.orderNo, state: "new", payment: "cod", paid: false, items: [{ name: item.name, qty: 2 }] });
    expect(r.receipt!.total).toBe(r.total);
    expect(await saved()).toBe(before + 1);
    const list = await listWebsiteOrders();
    expect(list.ok && list.rows.find((x) => x.orderNo === r.orderNo)).toMatchObject({ state: "new", paid: false, items: [{ name: item.name, qty: 2 }] });
    expect(guest.last()).toMatchObject({ orderNo: r.orderNo });
    expect(guest.attempt()).toBeNull();
  });

  it("the receipt carries no name, phone or address, and only the order's own random id opens it", async () => {
    const b = body(), r = await guest.send(b, basket());
    if (r.kind !== "received") throw new Error("not received");
    const text = JSON.stringify(r.receipt);
    for (const secret of [b.name, b.phone, b.address, String(b.lat)]) expect(text).not.toContain(secret);
    expect(await guest.check(crypto.randomUUID())).toEqual({ found: false });
    const ask = async (v: unknown) => (await status(new Request("http://test.local/api/website-order/status", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(v) }))).json();
    for (const bad of [{ id: "1" }, { id: r.orderNo }, {}, { id: "%" }]) expect(await ask(bad)).toEqual({ found: false });
    // a counter (POS) order is never shown, even to someone who knows its id
    const [o] = await (await getDb()).select().from(s.orders).where(eq(s.orders.id, r.id));
    const posId = crypto.randomUUID();
    await (await getDb()).insert(s.orders).values({ ...o, id: posId, orderNo: "CR-POS" });
    expect(await guest.check(posId)).toEqual({ found: false });
  });

  it("response lost after saving: finds the order and confirms it, without sending twice", async () => {
    const before = await saved();
    net.fault = "lost-response";
    const r = await guest.send(body(), basket());
    expect(r).toMatchObject({ kind: "received" });
    expect(await saved()).toBe(before + 1);
    expect(net.sent).toBe(1);
  });

  it("response lost and the check fails too: unknown, then the retry returns the same order", async () => {
    const before = await saved(), b = body();
    net.fault = "lost-response"; net.statusDown = true;
    expect(await guest.send(b, basket())).toMatchObject({ kind: "unknown" });
    const id = guest.attempt()!.id;
    net.fault = null; net.statusDown = false;
    // a new page (reload) keeps the same attempt
    const again = createGuestOrders({ fetch: fetcher, storage: store, sendTimeoutMs: 400, checkTimeoutMs: 2000 });
    const r = await again.send(b, basket());
    expect(r).toMatchObject({ kind: "received", id, sameBasket: true });
    expect(await saved()).toBe(before + 1);
  });

  it("basket changed after a lost answer: shows the order that was saved and does not claim the new basket", async () => {
    const b = body();
    net.fault = "lost-response"; net.statusDown = true;
    await guest.send(b, basket(1));
    net.fault = null; net.statusDown = false;
    const before = await saved();
    const r = await guest.send({ ...b, lines: [{ ...b.lines[0], quantity: 3 }] }, basket(3));
    expect(r).toMatchObject({ kind: "received", sameBasket: false });
    expect(r.kind === "received" && r.receipt!.items).toMatchObject([{ qty: 1 }]);
    expect(await saved()).toBe(before);
  });

  it.each(["offline", "hang", "bad-gateway"] as const)("%s: never says received, keeps the same id for the retry", async (fault) => {
    const before = await saved(), b = body();
    net.fault = fault;
    const r = await guest.send(b, basket());
    expect(r).toMatchObject({ kind: "unknown" });
    expect(await saved()).toBe(before);
    expect(guest.last()).toBeNull();
    const id = guest.attempt()!.id;
    net.fault = null;
    expect(await guest.send(b, basket())).toMatchObject({ kind: "received", id });
    expect(await saved()).toBe(before + 1);
  });

  it("rejected: gives the reason, saves nothing and forgets the attempt", async () => {
    const before = await saved();
    const r = await guest.send({ ...body(), lat: DEFAULT_SHOP.lat + 1 }, basket());
    expect(r).toMatchObject({ kind: "rejected", error: expect.stringMatching(/deliver up to/) });
    expect(await saved()).toBe(before);
    expect(guest.attempt()).toBeNull();
  });

  it("a double tap sends one request and saves one order", async () => {
    const before = await saved(), b = body();
    const [a, c] = await Promise.all([guest.send(b, basket()), guest.send(b, basket())]);
    expect(a).toEqual(c);
    expect(net.sent).toBe(1);
    expect(await saved()).toBe(before + 1);
  });

  it("two tabs sending the same attempt at once: one order, both told it was received", async () => {
    const before = await saved(), v = { ...body(), clientId: crypto.randomUUID() };
    const send = async () => (await place(new Request("http://test.local/api/website-order", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(v) }))).json();
    const [a, b] = await Promise.all([send(), send()]);
    expect(a).toMatchObject({ ok: true });
    expect(b).toMatchObject({ ok: true, orderNo: a.orderNo });
    expect(await saved()).toBe(before + 1);
  });

  it("a retry of a saved order succeeds even after ordering closed or three orders are waiting", async () => {
    const phone = "03111111111", first = { ...body(1, phone), clientId: crypto.randomUUID() };
    const send = async (v: unknown) => (await place(new Request("http://test.local/api/website-order", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(v) }))).json();
    const a = await send(first);
    for (let i = 0; i < 2; i++) await send({ ...body(1, phone), clientId: crypto.randomUUID() });
    expect(await send(first)).toMatchObject({ ok: true, orderNo: a.orderNo });
    const db = await getDb(), [biz] = await db.select().from(s.business).limit(1);
    await db.update(s.business).set({ settings: { ...(biz.settings as object), websiteOrdersOpen: false } });
    expect(await send(first)).toMatchObject({ ok: true, orderNo: a.orderNo });
    expect(await send({ ...body(), clientId: crypto.randomUUID() })).toMatchObject({ ok: false });
    await db.update(s.business).set({ settings: { ...(biz.settings as object), websiteOrdersOpen: true } });
  });

  it("refuses a form post from another site (only JSON is accepted)", async () => {
    const res = await place(new Request("http://test.local/api/website-order", { method: "POST", headers: { "content-type": "text/plain" }, body: "{}" }));
    expect(res.status).toBe(415);
  });

  it("the status follows the kitchen: accepted, and rejected is never shown as a success", async () => {
    const a = await guest.send(body(), basket()), b = await guest.send(body(), basket());
    if (a.kind !== "received" || b.kind !== "received") throw new Error("not received");
    expect(await decideWebsiteOrder(a.id, "accept")).toEqual({ ok: true });
    expect(await decideWebsiteOrder(b.id, "reject")).toEqual({ ok: true });
    expect(await guest.check(a.id)).toMatchObject({ found: true, receipt: { state: "accepted", paid: false } });
    expect(await guest.check(b.id)).toMatchObject({ found: true, receipt: { state: "rejected" } });
  });

  it("beyond 5 km the delivery charge is Rs 200, whatever the order is worth; beyond 10 km nothing is saved", async () => {
    const at = async (km: number, quantity: number) => guest.send({ ...body(quantity), lat: DEFAULT_SHOP.lat + km / 111.2 }, basket(quantity));
    for (const quantity of [1, 10]) {
      const r = await at(6, quantity);
      if (r.kind !== "received") throw new Error("not received");
      expect(r.receipt!.delivery).toBe(20_000);
      expect(r.receipt!.total).toBe(r.receipt!.subtotal - r.receipt!.discount + 20_000);
    }
    const near = await at(3, 1), nearBig = await at(3, 10);
    expect(near.kind === "received" && near.receipt!.delivery).toBe(10_000);
    expect(nearBig.kind === "received" && nearBig.receipt!.delivery).toBe(0);
    expect(await at(11, 1)).toMatchObject({ kind: "rejected" });
  });

  it("staff change the delivery charge before and after accepting: bill, cash to collect and the customer's page follow", async () => {
    const r = await guest.send({ ...body(), lat: DEFAULT_SHOP.lat + 6 / 111.2 }, basket());
    if (r.kind !== "received") throw new Error("not received");
    const load = await loadOrderForEdit(r.id);
    if (!load.ok) throw new Error(load.error);
    expect(load).toMatchObject({ waiting: true, blocked: null, deliveryCharge: 20_000 });
    const keep = load.lines.map((l) => ({ orderItemId: l.orderItemId, quantity: l.quantity }));
    expect(await applyOrderEdit(r.id, { keep, add: [], deliveryCharge: 15_000 }, undefined)).toMatchObject({ ok: true, newTotal: r.total - 5_000 });
    expect(await guest.check(r.id)).toMatchObject({ receipt: { state: "new", delivery: 15_000, total: r.total - 5_000 } });
    expect(await decideWebsiteOrder(r.id, "accept")).toEqual({ ok: true });
    expect(await applyOrderEdit(r.id, { keep, add: [], deliveryCharge: 0 }, undefined)).toMatchObject({ ok: true });
    expect(await guest.check(r.id)).toMatchObject({ receipt: { state: "accepted", delivery: 0, total: r.total - 20_000, paid: false } });
    const db = await getDb();
    const [d] = await db.select().from(s.deliveries).where(eq(s.deliveries.orderId, r.id)), [p] = await db.select().from(s.payments).where(eq(s.payments.orderId, r.id));
    expect([d.cashToCollect, p.amount, p.status]).toEqual([r.total - 20_000, r.total - 20_000, "pending"]);
    // items edited without a word about the charge: it stays
    expect(await applyOrderEdit(r.id, { keep: keep.map((k) => ({ ...k, quantity: 2 })), add: [] }, undefined)).toMatchObject({ ok: true });
    expect(await guest.check(r.id)).toMatchObject({ receipt: { delivery: 0 } });
    expect(await applyOrderEdit(r.id, { keep, add: [], deliveryCharge: 60_000 }, undefined)).toMatchObject({ ok: false });
  });

  it("a refresh shows the open order page again with its state now, until the customer closes it", async () => {
    const r = await guest.send(body(), basket());
    if (r.kind !== "received") throw new Error("not received");
    guest.viewing(r.id);
    const reloaded = () => createGuestOrders({ fetch: fetcher, storage: store });
    expect(await reloaded().reopen()).toMatchObject({ id: r.id, receipt: { state: "new" } });
    await decideWebsiteOrder(r.id, "accept");
    expect(await reloaded().reopen()).toMatchObject({ receipt: { state: "accepted" } });
    guest.viewing(null);
    expect(await reloaded().reopen()).toBeNull();
  });

  it("works when the browser refuses storage (private window)", async () => {
    const broken: GuestStore = { getItem: () => { throw new Error("no"); }, setItem: () => { throw new Error("no"); }, removeItem: () => { throw new Error("no"); } };
    const g = createGuestOrders({ fetch: fetcher, storage: broken, sendTimeoutMs: 400, checkTimeoutMs: 2000 });
    const b = body();
    net.fault = "lost-response"; net.statusDown = true;
    await g.send(b, basket());
    const id = g.attempt()!.id;
    net.fault = null; net.statusDown = false;
    expect(await g.send(b, basket())).toMatchObject({ kind: "received", id });
  });
});
