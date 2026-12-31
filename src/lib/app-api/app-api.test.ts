import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { sql, type SQL } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// A throw-away database: never the one in .env.local
const dir = mkdtempSync(path.join(tmpdir(), "crsp-app-api-"));
const popular = vi.hoisted(() => {
  for (const k of ["DATABASE_URL", "POSTGRES_URL", "CRSP_NO_SEED", "CRSP_DEMO_HISTORY", "CRSP_DESKTOP", "RESEND_API_KEY", "MAIL_FROM"]) process.env[k] = "";
  return { ids: [] as string[] };
});
vi.mock("server-only", () => ({}));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: () => {} })); // background work after the answer (alerts): needs a running Next server
vi.mock("@/lib/queries/menu", async (original) => ({ ...(await original<typeof import("@/lib/queries/menu")>()), popularItemIds: async () => popular.ids }));

import { POST as login } from "@/app/api/app/auth/login/route";
import { POST as register } from "@/app/api/app/auth/register/route";
import { POST as resend } from "@/app/api/app/auth/resend/route";
import { POST as verify } from "@/app/api/app/auth/verify/route";
import { GET as me } from "@/app/api/app/me/route";
import { GET as menu } from "@/app/api/app/menu/route";
import { GET as myOrders, POST as order } from "@/app/api/app/orders/route";
import { getDb } from "@/lib/db/client";
import { resetLimits } from "./http";

type Handler = (req: Request) => Promise<Response>;
type Json = Record<string, never> & { [k: string]: unknown };
const PASSWORD = "chicken-1234";

const call = async (h: Handler, body?: unknown, token?: string, headers: Record<string, string> = {}) => {
  const r = await h(new Request("https://shop.test/api/app/x", {
    method: body === undefined ? "GET" : "POST", body: body === undefined ? undefined : JSON.stringify(body),
    headers: { "content-type": "application/json", "x-real-ip": "1.2.3.4", ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
  }));
  const text = await r.text();
  return { status: r.status, body: (text.startsWith("{") ? JSON.parse(text) : {}) as Json };
};
const db = async <T>(q: SQL) => { const r = (await (await getDb()).execute(q)) as unknown as { rows?: T[] } | T[]; return Array.isArray(r) ? r : (r.rows ?? []); };
const person = (email: string, password = PASSWORD) => ({ name: "Test Person", email, phone: `03${Math.floor(1e8 + Math.random() * 9e8)}`, birthday: "1995-05-05", password });
/** The 60 seconds between two codes have passed. */
const aMinuteLater = (email: string) => db(sql`update mobile.accounts set code_sent_at = now() - interval '61 seconds' where email = ${email}`);

async function signedUp(email: string) {
  const r = await call(register, person(email));
  const v = await call(verify, { email, code: r.body.devCode, password: PASSWORD });
  expect(v.status).toBe(200);
  return v.body.token as unknown as string;
}
async function simpleItem() {
  const m = await call(menu);
  return (m.body.items as unknown as { id: string; price: number; available: boolean; groups: { min: number }[] }[]).find((i) => i.available && i.groups.every((g) => g.min === 0))!;
}

beforeAll(async () => {
  process.env.PGLITE_DIR = path.join(dir, "db");
  await getDb();
  await db(sql`update business set settings = settings || '{"websiteOrdersOpen": true}'::jsonb`);
}, 60_000);
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); resetLimits(); popular.ids = []; });
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("menu", () => {
  it("says which items are popular", async () => {
    const { id } = await simpleItem();
    popular.ids = [id];
    const items = (await call(menu)).body.items as unknown as { id: string; popular: boolean }[];
    expect(items.length).toBeGreaterThan(10);
    for (const i of items) expect(i.popular).toBe(i.id === id);
  });
});

describe("limits", () => {
  it("a made-up x-forwarded-for does not reset the limit", async () => {
    const tries = [];
    for (let i = 0; i < 11; i++) tries.push((await call(login, { email: "nobody@test.pk", password: "wrong" }, undefined, { "x-forwarded-for": `9.9.9.${i}` })).status);
    expect(tries).toEqual([...Array(10).fill(401), 429]);
  });
});

describe("orders", () => {
  it("sign up, sign in and order; the server decides the price", async () => {
    await signedUp("buyer@test.pk");
    const token = (await call(login, { email: "buyer@test.pk", password: PASSWORD })).body.token as unknown as string;
    const item = await simpleItem(), clientId = randomUUID();
    const send = () => call(order, { clientId, pickup: true, serviceType: "dine_in", tableNo: "4", lines: [{ itemId: item.id, quantity: 2, modifierIds: [], price: 1 }] }, token);
    const r = await send();
    expect(r.body.error).toBeUndefined();
    const again = await send();
    expect(again.body.orderNo).toBe(r.body.orderNo);
    const saved = await db<{ total: number; subtotal: number; tax_total: number; type: string; table_no: string }>(sql`select total::int, subtotal::int, tax_total::int, type::text, table_no from orders where id = ${clientId}::uuid`);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ subtotal: item.price * 2, total: r.body.total, type: "dine_in", table_no: "4" });
    const mine = (await call(myOrders, undefined, token)).body.orders as unknown as { id: string; state: string }[];
    expect(mine.map((o) => [o.id, o.state])).toEqual([[clientId, "new"]]);
  });
  it("needs a signed-in account", async () => {
    expect((await call(me)).status).toBe(401);
    expect((await call(myOrders)).status).toBe(401);
    expect((await call(order, {})).status).toBe(401);
  });
});

it("does not exist inside the shop's Windows app", async () => {
  vi.stubEnv("CRSP_DESKTOP", "1");
  for (const [h, b] of [[menu], [me], [myOrders], [order, {}], [login, {}], [register, {}], [verify, {}], [resend, {}]] as [Handler, unknown?][]) expect((await call(h, b)).status).toBe(404);
});
