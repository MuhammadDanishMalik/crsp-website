import { execFileSync } from "node:child_process";
import { createHash, createPrivateKey, generateKeyPairSync, randomBytes, type KeyObject } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { sql } from "drizzle-orm";
import { SignJWT } from "jose";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// A throw-away database: never the one in .env.local
const dir = mkdtempSync(path.join(tmpdir(), "crsp-mcp-auth-"));
vi.hoisted(() => {
  for (const k of ["DATABASE_URL", "POSTGRES_URL", "MCP_DATABASE_URL", "CRSP_NO_SEED", "CRSP_DEMO_HISTORY", "CRSP_DESKTOP", "MCP_DEV_TOKEN"]) process.env[k] = "";
  process.env.ADMIN_EMAIL = "owner@crsp.test"; process.env.ADMIN_PASSWORD = "test-only-password"; process.env.MCP_PUBLIC_URL = "https://shop.test";
});
vi.mock("server-only", () => ({}));

import { GET as resourceMetadata } from "@/app/.well-known/oauth-protected-resource/[[...path]]/route";
import { getDb } from "@/lib/db/client";
import { SEED_IDS } from "@/lib/db/seed";
import { loadUser } from "./accounts";
import { mcpConfig } from "./config";
import { oauthRoute } from "./oauth/adapter";
import { endConnection, hash, listConnections, saveConnection, setMayChange, SqlAdapter } from "./oauth/store";
import { mcpHttp, resetLimits } from "./server";

const B = "https://shop.test", OWNER = SEED_IDS.staff.owner, CLIENT = "https://claude.ai/oauth/mcp-oauth-client-metadata", BACK = "https://claude.ai/api/mcp/auth_callback";
let key: KeyObject;

const mcp = (token?: string, body: object = { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }) => mcpHttp(new Request(`${B}/api/mcp`, {
  method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body),
}));
/** A connection of this person, as the sign-in page makes it. */
async function connection(userId = OWNER) {
  const grantId = randomBytes(16).toString("hex"), who = (await loadUser(userId))!;
  await new SqlAdapter("Grant").upsert(grantId, { accountId: userId, clientId: CLIENT, exp: 9e9, iat: 0, jti: grantId } as never, 3600);
  await saveConnection({ grantId, userId, tenantId: who.user.tenantId, clientId: CLIENT, clientName: "Claude", mark: who.mark });
  return hash(grantId);
}
async function jwt(cid: string, over: { sub?: string; aud?: string; iss?: string; exp?: number; scope?: string; typ?: string; client_id?: string; key?: KeyObject } = {}) {
  return new SignJWT({ scope: over.scope ?? "business:read", client_id: over.client_id ?? CLIENT, cid }).setProtectedHeader({ alg: "ES256", typ: over.typ ?? "at+jwt" }).setSubject(over.sub ?? OWNER)
    .setAudience(over.aud ?? `${B}/api/mcp`).setIssuer(over.iss ?? `${B}/api/oauth`).setIssuedAt().setExpirationTime(over.exp ?? Math.floor(Date.now() / 1000) + 600).sign(over.key ?? key);
}

beforeAll(async () => {
  process.env.PGLITE_DIR = path.join(dir, "db");
  process.env.MCP_SIGNING_KEY = execFileSync("node", ["scripts/mcp-key.mjs"], { encoding: "utf8" }).trim();
  key = createPrivateKey({ key: Buffer.from(process.env.MCP_SIGNING_KEY, "base64"), format: "der", type: "pkcs8" });
  await getDb();
}, 60_000);
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); resetLimits(); });
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("tokens", () => {
  it("no token: 401 that says where to sign in", async () => {
    const r = await mcp(); expect(r.status).toBe(401);
    expect(r.headers.get("www-authenticate")).toContain(`resource_metadata="${B}/.well-known/oauth-protected-resource/api/mcp"`);
    expect(r.headers.get("location")).toBeNull();
  });
  it("changes only where the person allowed them, and off again at once", async () => {
    const cid = await connection(), tk = await jwt(cid), names = async () => { const x = await (await mcp(tk)).text(); return [x.includes('"get_business_overview"'), x.includes('"prepare_menu_price"'), x.includes('"apply_change"')]; };
    expect(await names()).toEqual([true, false, false]);
    await setMayChange(cid, SEED_IDS.staff.cashier, true); expect(await names()).toEqual([true, false, false]); // somebody else's connection
    await setMayChange(cid, OWNER, true); expect(await names()).toEqual([true, true, true]);
    await setMayChange(cid, OWNER, false); expect(await names()).toEqual([true, false, false]);
    expect(await (await mcp(tk, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "apply_change", arguments: { change_id: crypto.randomUUID(), confirm: "abc" } } })).text()).toMatch(/apply_change[^}]*not found/i);
  });
  it("a good token works", async () => { const r = await mcp(await jwt(await connection())); expect(r.status).toBe(200); expect(await r.text()).toContain("get_business_overview"); });
  it("refuses every wrong token", async () => {
    const cid = await connection(), other = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey, good = await jwt(cid);
    const none = `${Buffer.from('{"alg":"none","typ":"at+jwt"}').toString("base64url")}.${good.split(".")[1]}.`;
    const wrong: Record<string, string> = {
      expired: await jwt(cid, { exp: Math.floor(Date.now() / 1000) - 5 }), "wrong audience": await jwt(cid, { aud: "https://other.test/api/mcp" }), "audience is only the site": await jwt(cid, { aud: B }), "wrong issuer": await jwt(cid, { iss: "https://other.test" }),
      "other key": await jwt(cid, { key: other }), "not an access token": await jwt(cid, { typ: "JWT" }), "somebody else's name": await jwt(cid, { sub: SEED_IDS.staff.branch_manager }), "other client": await jwt(cid, { client_id: "https://claude.ai/other" }),
      "unknown connection": await jwt("nope"), "changed by hand": good.slice(0, -4) + "AAAA", unsigned: none, rubbish: "abc",
    };
    for (const [what, token] of Object.entries(wrong)) expect((await mcp(token)).status, what).toBe(401);
    expect((await mcp(good)).status).toBe(200);
  });
  it("a token without the scope: 403", async () => { expect((await mcp(await jwt(await connection(), { scope: "openid" }))).status).toBe(403); });
});

describe("the connection ends at once", () => {
  it("when it is revoked, and only by its owner", async () => {
    const cid = await connection(), token = await jwt(cid);
    expect(await endConnection(cid, SEED_IDS.staff.branch_manager)).toBe(false); expect((await mcp(token)).status).toBe(200);
    expect((await listConnections(OWNER)).map((c) => c.id)).toContain(cid);
    expect(await endConnection(cid, OWNER)).toBe(true); expect((await mcp(token)).status).toBe(401);
  });
  it("when the password changes, the person is switched off or loses the permission", async () => {
    const db = await getDb(), token = await jwt(await connection()), change = async (on: ReturnType<typeof sql>, off: ReturnType<typeof sql>) => { await db.execute(on); expect((await mcp(token)).status).toBe(401); await db.execute(off); expect((await mcp(token)).status).toBe(200); };
    const [{ h }] = (await db.execute(sql`select password_hash as h from staff where id = ${OWNER}::uuid`)).rows as { h: string }[];
    await change(sql`update staff set password_hash = 'x' where id = ${OWNER}::uuid`, sql`update staff set password_hash = ${h} where id = ${OWNER}::uuid`);
    await change(sql`update staff set is_active = false where id = ${OWNER}::uuid`, sql`update staff set is_active = true where id = ${OWNER}::uuid`);
    await change(sql`delete from role_permissions where role_id = ${SEED_IDS.roles.owner}::uuid and permission = 'money.view'`, sql`insert into role_permissions (role_id, permission) values (${SEED_IDS.roles.owner}, 'money.view')`);
  });
});

describe("switched off", () => {
  const off = async () => [(await mcp()).status, (await oauthRoute(new Request(`${B}/api/oauth/jwks`))).status, (await resourceMetadata(new Request(B), { params: Promise.resolve({}) })).status];
  it("404 everywhere in the shop app and while a setting is missing", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("CRSP_DESKTOP", "1"); expect(await off()).toEqual([404, 404, 404]); vi.unstubAllEnvs();
    for (const k of ["MCP_PUBLIC_URL", "MCP_SIGNING_KEY"]) { vi.stubEnv(k, ""); expect(await off(), k).toEqual([404, 404, 404]); vi.unstubAllEnvs(); }
    vi.stubEnv("MCP_PUBLIC_URL", "http://shop.test"); expect(await off()).toEqual([404, 404, 404]); vi.unstubAllEnvs();
    vi.stubEnv("NODE_ENV", "production"); expect(await off(), "production without the read-only user").toEqual([404, 404, 404]);
  });
  it("the development token works in development only", async () => {
    const dev = "d".repeat(40); vi.stubEnv("MCP_DEV_TOKEN", dev);
    expect((await mcp(dev)).status).toBe(200); expect((await mcp("e".repeat(40))).status).toBe(401);
    vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("MCP_DATABASE_URL", "postgresql://nobody@127.0.0.1:1/none"); expect((await mcp(dev)).status).toBe(401); vi.unstubAllEnvs();
    vi.stubEnv("MCP_DEV_TOKEN", "short"); expect((await mcp("short")).status).toBe(401);
  });
});

describe("signing in as Claude does", () => {
  const web = () => {
    const jar = new Map<string, string>(), real = fetch;
    vi.stubGlobal("fetch", async (u: string | URL | Request, o?: RequestInit) => String(u instanceof Request ? u.url : u) === CLIENT
      ? Response.json({ client_id: CLIENT, client_name: "Claude", redirect_uris: [BACK], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" }) : real(u, o));
    return async (url: string, body?: Record<string, string>) => {
      const r = await oauthRoute(new Request(new URL(url, B), { method: body ? "POST" : "GET", headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "), "x-real-ip": "1.2.3.4", ...(body ? { "content-type": "application/x-www-form-urlencoded" } : {}) }, body: body && new URLSearchParams(body) }));
      for (const c of r.headers.getSetCookie()) { const [k, ...v] = c.split(";")[0].split("="); if (v.join("=")) jar.set(k, v.join("=")); else jar.delete(k); }
      return r;
    };
  };
  const verifier = "v".repeat(50), ask = (o: Record<string, string> = {}) => `/api/oauth/auth?${new URLSearchParams({ client_id: CLIENT, redirect_uri: BACK, response_type: "code", scope: "business:read", state: "s", resource: `${B}/api/mcp`, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", ...o })}`;
  const connect = async (go: ReturnType<typeof web>) => {
    const page = (await go(ask())).headers.get("location")!, yes = await go(page, { answer: "yes", email: "owner@crsp.test", password: "test-only-password" });
    return new URL((await go(yes.headers.get("location")!)).headers.get("location")!);
  };
  const token = (go: ReturnType<typeof web>, o: Record<string, string>) => go("/api/oauth/token", { client_id: CLIENT, ...o });

  it("sign in, use, refresh once, revoke", async () => {
    const go = web(), back = await connect(go);
    expect(back.origin + back.pathname).toBe(BACK); expect(back.searchParams.get("state")).toBe("s"); expect(back.searchParams.get("iss")).toBe(`${B}/api/oauth`);
    const grab = { grant_type: "authorization_code", code: back.searchParams.get("code")!, redirect_uri: BACK, resource: `${B}/api/mcp` };
    const one = await (await token(go, { ...grab, code_verifier: verifier })).json(); expect(one).toMatchObject({ token_type: "Bearer", expires_in: 600, scope: "business:read" });
    expect((await mcp(one.access_token)).status).toBe(200);
    const two = await (await token(go, { grant_type: "refresh_token", refresh_token: one.refresh_token })).json(); expect((await mcp(two.access_token)).status).toBe(200);
    const saved = JSON.stringify((await (await getDb()).execute(sql`select * from mcp.oauth`)).rows); // a stolen backup holds nothing that can be used
    for (const secret of [one.refresh_token, two.refresh_token, two.access_token, grab.code]) expect(saved).not.toContain(secret);
    expect((await go("/api/oauth/token/revocation", { client_id: CLIENT, token: two.refresh_token })).status).toBe(200); expect((await mcp(two.access_token)).status).toBe(401);
    const again = await token(go, { grant_type: "refresh_token", refresh_token: two.refresh_token }); expect(again.status).toBe(400); expect(await again.json()).toMatchObject({ error: "invalid_grant" });
  });
  it("keeps the tick for changes with the connection", async () => {
    for (const [tick, want] of [["yes", true], [undefined, false]] as const) {
      const go = web(), page = (await go(ask())).headers.get("location")!; expect(await (await go(page)).text()).toContain('name="changes"');
      await go(page, { answer: "yes", email: "owner@crsp.test", password: "test-only-password", ...(tick ? { changes: tick } : {}) });
      expect((await listConnections(OWNER))[0].may_change).toBe(want);
    }
  });
  it("needs the right PKCE answer, and takes a code once", async () => {
    const go = web(), code = (await connect(go)).searchParams.get("code")!, grab = { grant_type: "authorization_code", code, redirect_uri: BACK, resource: `${B}/api/mcp` };
    expect((await token(go, { ...grab, code_verifier: "w".repeat(50) })).status).toBe(400);
    const code2 = (await connect(go)).searchParams.get("code")!, first = await token(go, { ...grab, code: code2, code_verifier: verifier }); expect(first.status).toBe(200);
    expect((await token(go, { ...grab, code: code2, code_verifier: verifier })).status).toBe(400); expect((await mcp((await first.json()).access_token)).status).toBe(401); // used twice: the connection is closed
  });
  it("asks for the password again, even minutes later in the same browser", async () => {
    const go = web(); await connect(go); const next = await go(ask()); expect(next.headers.get("location")).toMatch(/\/api\/oauth\/connect\//);
    expect((await go(ask({ prompt: "none" }))).headers.get("location")).toMatch(/error=(login|interaction)_required/);
  });
  it("sends codes to Claude only", async () => {
    const go = web();
    for (const o of [{ redirect_uri: "https://evil.test/cb" }, { client_id: "https://evil.test/client" }, { client_id: "https://claude.ai.evil.test/client" }, { code_challenge: "" }, { code_challenge_method: "plain" }, { resource: "https://evil.test/mcp" }] as Record<string, string>[]) {
      const to = (await go(ask(o))).headers.get("location") ?? ""; expect(to, JSON.stringify(o)).not.toMatch(/evil|\/connect\/|[?&]code=/);
    }
  });
  it("shows who asks, refuses wrong passwords and people without the business totals, then slows down", async () => {
    const go = web(), page = (await go(ask())).headers.get("location")!, html = await go(page);
    expect(html.headers.get("x-frame-options")).toBe("DENY"); expect(await html.text()).toMatch(/Claude[\s\S]*claude\.ai/);
    expect((await go(page, { answer: "yes", email: "manager@crsp.test", password: "admin123" })).status).toBe(401);
    expect((await go(page, { answer: "yes", email: "cashier@crsp.test", password: "admin123" })).status).toBe(403);
    for (let i = 0; i < 5; i++) expect((await go(page, { answer: "yes", email: "owner@crsp.test", password: `wrong${i}` })).status).toBe(401);
    expect((await go(page, { answer: "yes", email: "owner@crsp.test", password: "test-only-password" })).status).toBe(429);
    const no = await go((await go(page, { answer: "no" })).headers.get("location")!); expect(no.headers.get("location")).toMatch(/^https:\/\/claude\.ai\/api\/mcp\/auth_callback\?.*error=access_denied/);
  });
});

it("tells Claude where everything is", async () => {
  const get = (p?: string[]) => resourceMetadata(new Request(B), { params: Promise.resolve({ path: p }) });
  for (const p of [undefined, ["api", "mcp"]]) expect(await (await get(p)).json()).toMatchObject({ resource: `${B}/api/mcp`, authorization_servers: [`${B}/api/oauth`], scopes_supported: [mcpConfig.scope] });
  expect((await get(["other"])).status).toBe(404);
  const as = await (await oauthRoute(new Request(`${B}/api/oauth/.well-known/oauth-authorization-server`))).json();
  expect(as).toMatchObject({ issuer: `${B}/api/oauth`, code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"], client_id_metadata_document_supported: true });
});
