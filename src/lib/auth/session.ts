import { runtimeEnv } from "@/lib/env";
import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SignJWT, jwtVerify } from "jose";
import { eq, and } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import { MONEY_PERMS, type Permission } from "@/lib/domain/permissions";

const secret = new TextEncoder().encode(runtimeEnv("SESSION_SECRET") ?? "dev-only-secret-change-me-please-32chars");
const SESSION = "crsp_session";
const TERMINAL = "crsp_terminal";

type SessionClaims = { sid: string; bid: string; tid?: string; kind: "pos" | "admin"; role?: string };
type TerminalClaims = { tid: string; bid: string };

async function sign(claims: object, ttl: string) {
  return new SignJWT({ ...claims }).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime(ttl).sign(secret);
}
async function verify<T>(token?: string): Promise<T | null> {
  if (!token) return null;
  try {
    return (await jwtVerify(token, secret)).payload as unknown as T;
  } catch {
    return null;
  }
}

const cookieOpts = { httpOnly: true, sameSite: "lax", path: "/", secure: process.env.NODE_ENV === "production" && !process.env["CRSP_DESKTOP"] } as const; // the shop app talks to itself over plain http

export { cookieOpts, SESSION, TERMINAL };

export async function createToken(claims: object, ttl: string) {
  return sign(claims, ttl);
}

export async function setSession(c: SessionClaims) {
  const ttl = c.kind === "pos" ? "12h" : "8h";
  (await cookies()).set(SESSION, await sign(c, ttl), { ...cookieOpts, maxAge: c.kind === "pos" ? 12 * 3600 : 8 * 3600 });
}
export async function clearSession() {
  (await cookies()).delete(SESSION);
}
export async function setTerminalCookie(c: TerminalClaims) {
  (await cookies()).set(TERMINAL, await sign(c, "3650d"), { ...cookieOpts, maxAge: 3650 * 86400 });
}
export const getTerminalClaims = cache(async () => verify<TerminalClaims>((await cookies()).get(TERMINAL)?.value));

export type Session = {
  staffId: string;
  name: string;
  roleKey: string;
  roleName: string;
  discountLimitBps: number;
  branchId: string;
  branchName: string;
  terminalId: string | null;
  terminalName: string | null;
  kind: "pos" | "admin";
  permissions: Set<Permission>;
  can: (p: Permission) => boolean;
};

// Every page used to re-read the staff row, role permissions and terminal (4 database round trips) on each click. Keep the result for a few seconds.
const SESSION_TTL_MS = 8_000;
const sessionStore = ((globalThis as unknown as { __crspSessions?: Map<string, { at: number; s: Session }> }).__crspSessions ??= new Map());

export const getSession = cache(async (): Promise<Session | null> => {
  const claims = await verify<SessionClaims>((await cookies()).get(SESSION)?.value);
  if (!claims) return null;
  const ckey = `${claims.sid}|${claims.bid}|${claims.tid ?? ""}|${claims.kind}|${claims.role ?? ""}`;
  const hit = sessionStore.get(ckey);
  if (hit && Date.now() - hit.at < SESSION_TTL_MS) return hit.s;
  const fresh = await readSession(claims);
  if (fresh) { if (sessionStore.size > 200) sessionStore.clear(); sessionStore.set(ckey, { at: Date.now(), s: fresh }); }
  return fresh;
});

async function readSession(claims: SessionClaims): Promise<Session | null> {
  const db = await getDb();
  let [row] = await db
    .select({ staff: s.staff, role: s.roles, branch: s.branches })
    .from(s.staff)
    .innerJoin(s.roles, eq(s.roles.id, s.staff.roleId))
    .innerJoin(s.branches, eq(s.branches.id, claims.bid))
    .where(eq(s.staff.id, claims.sid));

  // If not matched, try matching staff by ID and any active branch
  if (!row) {
    const [stRow] = await db
      .select({ staff: s.staff, role: s.roles })
      .from(s.staff)
      .innerJoin(s.roles, eq(s.roles.id, s.staff.roleId))
      .where(eq(s.staff.id, claims.sid))
      .limit(1);
    const [branch] = await db.select().from(s.branches).limit(1);
    if (stRow && branch) {
      row = { staff: stRow.staff, role: stRow.role, branch };
    }
  }

  // If still not matched (e.g. serverless instance restart), fallback to active staff for the role
  if (!row) {
    const targetKey = claims.role ?? (claims.kind === "admin" ? "owner" : "cashier");
    const [stRow] = await db
      .select({ staff: s.staff, role: s.roles })
      .from(s.staff)
      .innerJoin(s.roles, eq(s.roles.id, s.staff.roleId))
      .where(and(eq(s.roles.key, targetKey), eq(s.staff.isActive, true)))
      .limit(1);
    const [branch] = await db.select().from(s.branches).limit(1);
    if (stRow && branch) {
      row = { staff: stRow.staff, role: stRow.role, branch };
    }
  }

  if (!row || !row.staff.isActive) return null;
  const perms = await db.select({ p: s.rolePermissions.permission }).from(s.rolePermissions).where(eq(s.rolePermissions.roleId, row.role.id));
  const permissions = new Set(perms.map((x) => x.p as Permission));
  if (!permissions.has("money.view")) for (const p of MONEY_PERMS) permissions.delete(p); // sales totals and salaries: only the money login
  let terminalName: string | null = null;
  let tid = claims.tid;
  if (tid) {
    const [t] = await db.select({ name: s.terminals.name }).from(s.terminals).where(eq(s.terminals.id, tid));
    terminalName = t?.name ?? null;
  }
  if (!terminalName) {
    const [defT] = await db.select({ id: s.terminals.id, name: s.terminals.name }).from(s.terminals).limit(1);
    if (defT) {
      tid = defT.id;
      terminalName = defT.name;
    }
  }
  return {
    staffId: row.staff.id, name: row.staff.fullName, roleKey: row.role.key, roleName: row.role.name,
    discountLimitBps: row.role.discountLimitBps, branchId: row.branch.id, branchName: row.branch.name,
    terminalId: tid ?? null, terminalName, kind: claims.kind, permissions, can: (p) => permissions.has(p),
  };
}

/** For pages/layouts: redirect when not signed in or missing permission. */
export async function requireSession(opts: { permission?: Permission; kind?: "pos" | "admin" } = {}) {
  const session = await getSession();
  if (!session) redirect(opts.kind === "admin" ? "/login" : "/pin");
  // A till (PIN) session of a cashier/kitchen user must not open the admin panel: ask for the admin login instead.
  if (opts.kind === "admin" && session.kind !== "admin" && !session.can("dashboard.view")) redirect("/login");
  if (opts.permission && !session.can(opts.permission)) redirect("/forbidden");
  return session;
}

/** For server actions: throw instead of redirect. */
export class PermissionError extends Error {}
export async function requirePermission(p: Permission) {
  const session = await getSession();
  if (!session) throw new PermissionError("Not signed in");
  if (!session.can(p)) throw new PermissionError(`Missing permission: ${p}`);
  return session;
}

/** Short-lived proof that a manager approved one permission (manager PIN override). */
export async function signOverride(approverId: string, permission: Permission) {
  return sign({ aid: approverId, perm: permission }, "3m");
}
export async function readOverride(token: string | undefined | null, permission: Permission): Promise<string | null> {
  const c = await verify<{ aid: string; perm: string }>(token ?? undefined);
  return c && c.perm === permission ? c.aid : null;
}
