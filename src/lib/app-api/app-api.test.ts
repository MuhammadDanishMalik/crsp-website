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

import { POST as remove } from "@/app/api/app/account/delete/route";
import { POST as removeRequest } from "@/app/api/app/account/delete/request/route";
import { POST as forgot } from "@/app/api/app/auth/forgot/route";
import { POST as login } from "@/app/api/app/auth/login/route";
import { POST as register } from "@/app/api/app/auth/register/route";
import { POST as resend } from "@/app/api/app/auth/resend/route";
import { POST as reset } from "@/app/api/app/auth/reset/route";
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

describe("sign up", () => {
  it("signing up again with someone's email cannot plant a password", async () => {
    const email = "victim@test.pk";
    const first = await call(register, person(email));
    expect((await call(register, person(email, "attacker-pass"))).status).toBe(429);
    expect((await db<{ n: number }>(sql`select count(*)::int as n from mobile.accounts where email = ${email}`))[0].n).toBe(1);
    await aMinuteLater(email);
    const second = await call(register, person(email, "attacker-pass"));
    expect((await call(verify, { email, code: first.body.devCode, password: PASSWORD })).status).toBe(400); // the older code is dead
    const r = await call(verify, { email, code: second.body.devCode, password: PASSWORD });
    expect([r.status, r.body.error]).toEqual([400, "Please sign up again"]);
    expect((await db<{ verified: boolean }>(sql`select verified from mobile.accounts where email = ${email}`))[0].verified).toBe(false);
  });
  it("email limit used up: a clear message, and the person can try again", async () => {
    const email = "late@test.pk";
    vi.stubEnv("RESEND_API_KEY", "test"); vi.stubEnv("MAIL_FROM", "CRSP <noreply@test.pk>");
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 429 }));
    const r = await call(register, person(email));
    expect([r.status, r.body.error]).toEqual([502, "Could not send the email. Please try again."]);
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 200 }));
    await aMinuteLater(email);
    const again = await call(register, person(email));
    expect(again).toEqual({ status: 200, body: { email } }); // and no code in the answer when a real email is sent
  });
});

describe("forgot password", () => {
  it("sets the new password and signs out other phones", async () => {
    const email = "forgets@test.pk", old = await signedUp(email);
    await aMinuteLater(email);
    const { body } = await call(forgot, { email });
    const r = await call(reset, { email, code: body.devCode, password: "new-password-1" });
    expect(r.status).toBe(200);
    expect((await call(me, undefined, old)).status).toBe(401);
    expect((await call(myOrders, undefined, old)).status).toBe(401);
    expect((await call(me, undefined, r.body.token as unknown as string)).status).toBe(200);
    expect((await call(login, { email, password: PASSWORD })).status).toBe(401);
    expect((await call(login, { email, password: "new-password-1" })).status).toBe(200);
    expect((await call(reset, { email, code: body.devCode, password: "again-again" })).status).toBe(400); // a code works once
  });
  it("answers the same for an unknown email", async () => {
    await signedUp("known@test.pk"); await aMinuteLater("known@test.pk");
    vi.stubEnv("RESEND_API_KEY", "test"); vi.stubEnv("MAIL_FROM", "CRSP <noreply@test.pk>");
    const sent: string[] = [];
    vi.stubGlobal("fetch", async (_: string, init: RequestInit) => { sent.push(JSON.parse(String(init.body)).to[0]); return new Response("{}"); });
    expect(await call(forgot, { email: "known@test.pk" })).toEqual({ status: 200, body: {} });
    expect(await call(forgot, { email: "known@test.pk" })).toEqual({ status: 200, body: {} }); // again within the minute
    expect(await call(forgot, { email: "unknown@test.pk" })).toEqual({ status: 200, body: {} });
    expect(sent).toEqual(["known@test.pk"]);
  });
});

describe("delete account", () => {
  it("removes the account but not the order", async () => {
    const email = "leaves@test.pk", token = await signedUp(email), item = await simpleItem(), clientId = randomUUID();
    expect((await call(order, { clientId, pickup: true, lines: [{ itemId: item.id, quantity: 1, modifierIds: [] }] }, token)).status).toBe(200);
    const before = await db(sql`select * from orders where id = ${clientId}::uuid`);
    await aMinuteLater(email);
    const { body } = await call(removeRequest, { email });
    expect((await call(remove, { email, code: body.devCode })).status).toBe(200);
    expect((await call(me, undefined, token)).status).toBe(401);
    expect(await db(sql`select 1 from mobile.accounts where email = ${email}`)).toHaveLength(0);
    expect(await db(sql`select 1 from mobile.orders where order_id = ${clientId}::uuid`)).toHaveLength(0);
    expect(await db(sql`select 1 from notification_log where recipient = ${email}`)).toHaveLength(0);
    expect(await db(sql`select * from orders where id = ${clientId}::uuid`)).toEqual(before);
  });
  it("a code works only for what it was sent for, and five wrong tries burn it", async () => {
    const email = "careful@test.pk", token = await signedUp(email);
    await aMinuteLater(email);
    const resetCode = (await call(forgot, { email })).body.devCode;
    expect((await call(remove, { email, code: resetCode })).status).toBe(400);
    await aMinuteLater(email);
    const code = String((await call(removeRequest, { email })).body.devCode), wrong = code === "000000" ? "111111" : "000000";
    expect((await call(reset, { email, code, password: "new-password-1" })).status).toBe(400);
    for (let i = 0; i < 5; i++) expect((await call(remove, { email, code: wrong })).body.error).toBe("Wrong code");
    expect((await call(remove, { email, code })).status).toBe(400);
    expect((await call(me, undefined, token)).status).toBe(200);
  });
});

it("does not exist inside the shop's Windows app", async () => {
  vi.stubEnv("CRSP_DESKTOP", "1");
  for (const [h, b] of [[menu], [me], [myOrders], [order, {}], [login, {}], [register, {}], [verify, {}], [resend, {}], [forgot, {}], [reset, {}], [removeRequest, {}], [remove, {}]] as [Handler, unknown?][]) expect((await call(h, b)).status).toBe(404);
});
