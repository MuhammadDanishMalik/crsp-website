/**
 * The website checkout's side of sending an order from a phone on a weak connection.
 *  - The order's id is made and remembered BEFORE sending and used again on every retry, so one order is never made twice.
 *  - "Received" is said only when the server says it saved the order, or shows it to us.
 *  - A lost answer is looked up; if that fails too the result is "unknown", never success or failure.
 * No React and no Next here, so it can be tested with a fake network.
 */
export type Receipt = {
  orderNo: string; state: "new" | "accepted" | "rejected"; cancelled: boolean; done: boolean; pickup: boolean; createdAt: string;
  payment: "cod" | "checking" | "confirmed" | "rejected"; paid: boolean; paidBy: string | null;
  items: { name: string; qty: number; total: number; mods: string[] }[];
  subtotal: number; discount: number; delivery: number; total: number;
};
/** What was in the basket when it was sent: shown if the receipt cannot be fetched, and compared with the saved order. */
export type Basket = { items: { name: string; qty: number; mods: string[] }[]; total: number };
export type Check = { found: true; receipt: Receipt } | { found: false } | null; // null: we could not ask
export type Outcome =
  | { kind: "received"; id: string; orderNo: string; total: number; receipt: Receipt | null; sameBasket: boolean }
  | { kind: "rejected"; error: string }
  | { kind: "unknown" };
export type Attempt = { id: string; at: number };
export type LastOrder = { id: string; orderNo: string; at: number };
export type GuestStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const ATTEMPT_KEY = "crsp.site.attempt";
const LAST_KEY = "crsp.site.paidOrder"; // the old name is kept, so an order being watched before this change stays visible
const VIEW_KEY = "crsp.site.orderOpen";
const ATTEMPT_LIFE = 2 * 3600_000, LAST_LIFE = 12 * 3600_000;

const contents = (items: Basket["items"]) => items.map((i) => `${i.qty}×${i.name}[${[...i.mods].sort().join(",")}]`).sort().join(";");

export function createGuestOrders(env: { fetch?: typeof fetch; storage?: GuestStore; sendTimeoutMs?: number; checkTimeoutMs?: number } = {}) {
  const spare = new Map<string, string>(); // private windows refuse storage: remember it while the page is open
  const disk = () => env.storage ?? localStorage;
  const read = <T,>(key: string, life: number): T | null => {
    let raw = spare.get(key) ?? null;
    try { raw = disk().getItem(key) ?? raw; } catch { /* private mode */ }
    try { const v = JSON.parse(raw ?? "null") as (T & { at: number }) | null; return v && Date.now() - v.at < life ? v : null; } catch { return null; }
  };
  const write = (key: string, value: object | null) => {
    if (value) spare.set(key, JSON.stringify(value)); else spare.delete(key);
    try { if (value) disk().setItem(key, JSON.stringify(value)); else disk().removeItem(key); } catch { /* private mode */ }
  };

  /** POST with a time limit; throws when there is no usable answer. */
  async function post(url: string, body: unknown, ms: number): Promise<unknown> {
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), ms);
    try {
      const res = await (env.fetch ?? fetch)(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: stop.signal, cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } finally { clearTimeout(timer); }
  }

  const check = async (id: string): Promise<Check> => {
    try {
      const r = (await post("/api/website-order/status", { id }, env.checkTimeoutMs ?? 8_000)) as Check;
      return r && typeof r.found === "boolean" ? r : null;
    } catch { return null; }
  };

  function received(id: string, orderNo: string, total: number, receipt: Receipt | null, basket: Basket): Outcome {
    write(ATTEMPT_KEY, null);
    write(LAST_KEY, { id, orderNo, at: Date.now() });
    return { kind: "received", id, orderNo, total, receipt, sameBasket: !receipt || contents(receipt.items) === contents(basket.items) };
  }
  const found = (id: string, c: Check, basket: Basket) => (c?.found ? received(id, c.receipt.orderNo, c.receipt.total, c.receipt, basket) : null);

  async function run(order: object, basket: Basket): Promise<Outcome> {
    const earlier = read<Attempt>(ATTEMPT_KEY, ATTEMPT_LIFE);
    if (earlier) {
      const already = found(earlier.id, await check(earlier.id), basket);
      if (already) return already;
    }
    const id = earlier?.id ?? crypto.randomUUID();
    write(ATTEMPT_KEY, { id, at: Date.now() });
    let r: { ok?: boolean; orderNo?: string; total?: number; error?: string; unknown?: boolean };
    try {
      r = (await post("/api/website-order", { ...order, clientId: id }, env.sendTimeoutMs ?? 25_000)) as typeof r;
    } catch {
      return found(id, await check(id), basket) ?? { kind: "unknown" };
    }
    if (r?.ok === true && r.orderNo) {
      const c = await check(id);
      return received(id, r.orderNo, r.total ?? basket.total, c?.found ? c.receipt : null, basket);
    }
    const saved = found(id, await check(id), basket); // a twin of this request may have saved it a moment ago
    if (saved) return saved;
    if (r?.ok !== false || r.unknown || !r.error) return { kind: "unknown" };
    write(ATTEMPT_KEY, null);
    return { kind: "rejected", error: r.error };
  }

  let sending: Promise<Outcome> | null = null;
  return {
    /** A second tap while the first is on its way gets the first one's answer. */
    send(order: object, basket: Basket): Promise<Outcome> {
      return (sending ??= run(order, basket).finally(() => { sending = null; }));
    },
    check,
    /** An order that was sent and never answered. */
    attempt: () => read<Attempt>(ATTEMPT_KEY, ATTEMPT_LIFE),
    /** Look for it again (the "Check again" button, and when the customer comes back to the page). */
    async recover(basket: Basket): Promise<Outcome | { kind: "not-yet" } | null> {
      const a = read<Attempt>(ATTEMPT_KEY, ATTEMPT_LIFE);
      if (!a) return null;
      const c = await check(a.id);
      return found(a.id, c, basket) ?? (c ? { kind: "not-yet" } : { kind: "unknown" });
    },
    last: () => read<LastOrder>(LAST_KEY, LAST_LIFE),
    forgetLast: () => { write(LAST_KEY, null); write(VIEW_KEY, null); },
    /** The order page is open (id) or was closed by the customer (null): a refresh shows it again until they close it. */
    viewing: (id: string | null) => write(VIEW_KEY, id ? { id, at: Date.now() } : null),
    /** The order whose page was open before a refresh, with its state now. */
    async reopen(): Promise<{ id: string; receipt: Receipt } | null> {
      const v = read<{ id: string; at: number }>(VIEW_KEY, LAST_LIFE);
      const c = v && (await check(v.id));
      return v && c?.found ? { id: v.id, receipt: c.receipt } : null;
    },
  };
}

/** The one used by the page. */
export const guestOrders = createGuestOrders();
