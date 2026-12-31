import "server-only";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { oauthHttp } from "./http";

const MAX_BODY = 64 * 1024;

/**
 * The OAuth library speaks Node's request and response; an App Router route gets the web ones. This gives the library
 * a Node pair that is not connected to anything, and turns what it wrote into a web Response.
 */
export async function oauthRoute(request: Request): Promise<Response> {
  const url = new URL(request.url), path = url.pathname.replace(/^\/api\/oauth(?=\/)/, "").replace(/^\/\.well-known\/([\w-]+)\/api\/oauth$/, "/.well-known/$1");
  const body = Buffer.from(await request.arrayBuffer());
  if (body.length > MAX_BODY) return new Response("Too much data", { status: 413 });

  const req = new IncomingMessage(new Socket());
  req.method = request.method; req.url = path + url.search; req.httpVersion = "1.1"; req.httpVersionMajor = 1; req.httpVersionMinor = 1;
  request.headers.forEach((v, k) => { req.headers[k] = v; });
  delete req.headers["transfer-encoding"]; req.headers["content-length"] = String(body.length);
  if (body.length) req.push(body);
  req.push(null);

  const res = new ServerResponse(req), parts: Buffer[] = [];
  const add = (c: unknown, enc?: unknown) => { if (typeof c === "string" || c instanceof Uint8Array) parts.push(Buffer.from(c as string, typeof enc === "string" ? (enc as BufferEncoding) : undefined)); };
  const done = new Promise<void>((resolve) => {
    res.write = ((c: unknown, enc?: unknown) => { add(c, enc); return true; }) as typeof res.write;
    res.end = ((c?: unknown, enc?: unknown) => { add(c, enc); res.emit("finish"); resolve(); return res; }) as typeof res.end;
  });
  await oauthHttp(req, res, path);
  await done;

  const headers = new Headers();
  for (const [k, v] of Object.entries(res.getHeaders())) {
    if (v === undefined || k === "content-length" || k === "transfer-encoding") continue;
    for (const one of Array.isArray(v) ? v : [String(v)]) headers.append(k, one);
  }
  const empty = request.method === "HEAD" || res.statusCode === 204 || res.statusCode === 304;
  return new Response(empty ? null : Buffer.concat(parts), { status: res.statusCode, headers });
}
