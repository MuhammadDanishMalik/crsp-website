import "server-only";
import type { IncomingMessage, ServerResponse } from "node:http";
import { mayConnect, signIn } from "../accounts";
import { mcpConfig, offReason, publicOrigin, resourceUrl } from "../config";
import { connectPage, errorPage } from "./pages";
import { provider } from "./provider";
import { saveConnection } from "./store";

/**
 * Everything under /api/oauth, in Node's request and response (adapter.ts makes them).
 */
export async function oauthHttp(req: IncomingMessage, res: ServerResponse, path: string) {
  if (offReason()) { res.statusCode = 404; return void res.end("Not found"); }
  const origin = new URL(publicOrigin()!), query = (req.url ?? "").split("?")[1];
  // the library builds its addresses from these: always the configured one, whatever the visitor sent
  req.headers.host = origin.host; req.headers["x-forwarded-host"] = origin.host; req.headers["x-forwarded-proto"] = origin.protocol.slice(0, -1);
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'");
  res.setHeader("Referrer-Policy", "no-referrer");
  const connect = /^\/connect\/([\w-]{10,100})$/.exec(path);
  if (connect) return connectStep(req, res);
  const tail = path + (query ? `?${query}` : "");
  (req as IncomingMessage & { originalUrl?: string }).originalUrl = mcpConfig.oauthPath + tail; // tells the library where it is mounted
  req.url = tail;
  await provider().callback()(req, res);
}

const send = (res: ServerResponse, status: number, html: string) => {
  res.statusCode = status; res.setHeader("Content-Type", "text/html; charset=utf-8"); res.setHeader("Cache-Control", "no-store"); res.end(html);
};

async function form(req: IncomingMessage): Promise<URLSearchParams> {
  let text = "";
  for await (const part of req) { text += part; if (text.length > 4096) throw new Error("too big"); }
  return new URLSearchParams(text);
}

/* Wrong passwords: 5 per e-mail and 20 per address in 15 minutes. One server process, so memory is enough. */
const WINDOW = 15 * 60_000, misses = new Map<string, number[]>();
const recent = (key: string) => (misses.get(key) ?? []).filter((t) => Date.now() - t < WINDOW);
const blocked = (email: string, ip: string) => recent(`e:${email}`).length >= 5 || recent(`i:${ip}`).length >= 20;
function miss(email: string, ip: string) {
  if (misses.size > 5000) for (const k of misses.keys()) if (!recent(k).length) misses.delete(k);
  for (const k of [`e:${email}`, `i:${ip}`]) misses.set(k, [...recent(k), Date.now()]);
}
/** nginx puts the real address in X-Real-IP; the first part of X-Forwarded-For can be made up by the visitor. */
const ipOf = (req: IncomingMessage) => String(req.headers["x-real-ip"] ?? req.socket?.remoteAddress ?? "unknown");

/** One page: who asks, what they get, sign in, allow. The password is asked every time, even with an open session. */
async function connectStep(req: IncomingMessage, res: ServerResponse) {
  const p = provider();
  let details: Awaited<ReturnType<typeof p.interactionDetails>>;
  try { details = await p.interactionDetails(req, res); } catch { return send(res, 400, errorPage("This sign-in page has expired.")); }
  const clientId = String(details.params.client_id), client = await p.Client.find(clientId);
  if (!client) return send(res, 400, errorPage("Unknown app."));
  const clientName = client.clientName ?? new URL(clientId).hostname, back = new URL(String(details.params.redirect_uri));
  const show = (status: number, error?: string, email?: string) => send(res, status, connectPage({
    action: `${mcpConfig.oauthPath}/connect/${details.uid}`, clientName, clientHost: new URL(clientId).hostname,
    sendsTo: back.protocol === "http:" ? `an app on this computer (${back.host})` : back.host, error, email,
  }));
  if (req.method === "GET") return show(200);
  if (req.method !== "POST") return send(res, 405, errorPage("Not allowed."));

  const data = await form(req).catch(() => null);
  if (!data) return send(res, 413, errorPage("Too much data."));
  if (data.get("answer") !== "yes") return p.interactionFinished(req, res, { error: "access_denied", error_description: "The connection was cancelled" }, { mergeWithLastSubmission: false });

  const email = (data.get("email") ?? "").trim().toLowerCase(), password = data.get("password") ?? "", ip = ipOf(req);
  if (blocked(email, ip)) return show(429, "Too many wrong attempts. Wait 15 minutes and try again.", email);
  const found = email && password ? await signIn(email, password) : null;
  if (!found) { miss(email, ip); return show(401, "Wrong e-mail or password.", email); }
  if (!mayConnect(found.user)) return show(403, "This account may not see the business totals, so it cannot connect Claude.", email);
  misses.delete(`e:${email}`);

  const grant = new p.Grant({ accountId: found.user.id, clientId });
  grant.addOIDCScope("openid");
  grant.addResourceScope(resourceUrl(), mcpConfig.scope);
  const grantId = await grant.save();
  await saveConnection({ grantId, userId: found.user.id, tenantId: found.user.tenantId, clientId, clientName, mark: found.mark, mayChange: data.get("changes") === "yes" });
  await p.interactionFinished(req, res, { login: { accountId: found.user.id, remember: false }, consent: { grantId } }, { mergeWithLastSubmission: false });
}
