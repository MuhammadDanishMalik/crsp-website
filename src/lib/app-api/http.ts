import "server-only";
import { SignJWT, jwtVerify } from "jose";
import { z } from "zod";
import { runtimeEnv } from "@/lib/env";

/** Shared pieces of the Android app API (/api/app/*). Rules: android/RULES.md */
export class ApiError extends Error {
  constructor(message: string, public status = 400, public extra: Record<string, unknown> = {}) { super(message); }
}

/** Wraps a handler: JSON errors, and nothing at all inside the Windows shop app (the app talks to the website only). */
export const handle = (fn: (req: Request) => Promise<unknown>) => async (req: Request) => {
  if (runtimeEnv("CRSP_DESKTOP")) return new Response("Not found", { status: 404 });
  try {
    return Response.json(await fn(req));
  } catch (e) {
    if (e instanceof ApiError) return Response.json({ error: e.message, ...e.extra }, { status: e.status });
    if (e instanceof z.ZodError) return Response.json({ error: e.issues[0]?.message ?? "Please check your details" }, { status: 400 });
    console.error(e);
    return Response.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
};

export const body = async <T extends z.ZodType>(req: Request, schema: T): Promise<z.infer<T>> =>
  schema.parse(await req.json().catch(() => { throw new ApiError("Invalid request"); }));

const hits = new Map<string, number[]>();
export function rateLimit(req: Request, bucket: string, limit: number, windowMs = 10 * 60_000) {
  const ip = req.headers.get("x-real-ip") ?? "unknown"; // set by nginx; the start of x-forwarded-for can be written by the caller
  const key = `${bucket}:${ip}`, now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= limit) throw new ApiError("Too many attempts. Please wait a few minutes.", 429);
  if (hits.size > 5000) hits.clear();
  hits.set(key, [...recent, now]);
}

/** Tests only. */
export const resetLimits = () => hits.clear();

const secret = () => {
  const s = runtimeEnv("SESSION_SECRET");
  if (!s && process.env.NODE_ENV === "production") throw new Error("SESSION_SECRET is required");
  return new TextEncoder().encode(s ?? "dev-only-secret-change-me-please-32chars");
};
/** audience "app" keeps these tokens apart from the staff session cookies, which are signed with the same secret. */
export const signToken = (accountId: string, version: number) =>
  new SignJWT({ v: version }).setProtectedHeader({ alg: "HS256" }).setSubject(accountId).setAudience("app").setIssuedAt().setExpirationTime("90d").sign(secret());

/** Only what the token says. Routes use currentAccount() (accounts.ts), which also checks that the account still accepts it. */
export async function readToken(req: Request): Promise<{ accountId: string; version: number }> {
  const token = req.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  try {
    const { payload } = await jwtVerify(token, secret(), { audience: "app" });
    if (payload.sub) return { accountId: payload.sub, version: Number(payload.v ?? 0) };
  } catch { /* expired or invalid */ }
  throw new ApiError("Please sign in again", 401);
}
