import "server-only";
import { timingSafeEqual } from "node:crypto";
import type { AuthInfo } from "@modelcontextprotocol/server";
import { jwtVerify } from "jose";
import { runtimeEnv } from "@/lib/env";
import { firstOwner, loadUser, mayConnect } from "./accounts";
import { issuerUrl, mcpConfig, resourceUrl } from "./config";
import { keys } from "./oauth/keys";
import { stillValid } from "./oauth/provider";
import { touchConnection } from "./oauth/store";
import type { McpUser } from "./types";

/** Signature, issuer, audience, expiry, then the person and the connection as they are NOW. Undefined = 401. */
export async function verifyToken(_req: Request, token?: string): Promise<AuthInfo | undefined> {
  if (!token) return undefined;
  // `next build` replaces NODE_ENV, so in a production build this block is not even in the code
  if (process.env.NODE_ENV !== "production") {
    const dev = await developer(token);
    if (dev) return dev;
  }
  let claims: { sub?: string; cid?: unknown; client_id?: unknown; scope?: unknown; exp?: number };
  try {
    claims = (await jwtVerify(token, keys().publicKey, { issuer: issuerUrl(), audience: resourceUrl(), algorithms: ["ES256"], typ: "at+jwt", requiredClaims: ["exp", "sub", "cid", "client_id"] })).payload;
  } catch { return undefined; }
  if (!claims.sub || typeof claims.cid !== "string") return undefined;
  const ok = await stillValid(claims.sub, claims.cid);
  if (!ok || ok.link.client_id !== claims.client_id) return undefined;
  await touchConnection(claims.cid);
  return { token, clientId: ok.link.client_id, scopes: String(claims.scope ?? "").split(" ").filter(Boolean), expiresAt: claims.exp, extra: { user: ok.user, connection: claims.cid, mayChange: ok.link.may_change === true } };
}

/** MCP_DEV_TOKEN: skips the sign-in on a developer's computer. 32+ characters. */
async function developer(token: string): Promise<AuthInfo | undefined> {
  const want = runtimeEnv("MCP_DEV_TOKEN") ?? "";
  if (want.length < 32 || token.length !== want.length || !timingSafeEqual(Buffer.from(token), Buffer.from(want))) return undefined;
  const id = await firstOwner(), found = id && (await loadUser(id));
  return found && mayConnect(found.user) ? { token, clientId: "development", scopes: [mcpConfig.scope], expiresAt: Math.floor(Date.now() / 1000) + 600, extra: { user: found.user } } : undefined;
}

/** The connection behind the token, and whether the person allowed changes for it. The development token only reads. */
export const connectionOf = (auth?: AuthInfo) => ({ connection: String(auth?.extra?.connection ?? ""), mayChange: auth?.extra?.mayChange === true && !!auth.extra.connection });
export const userOf = (auth?: AuthInfo) => auth?.extra?.user as McpUser | undefined;
