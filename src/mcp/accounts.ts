import "server-only";
import { createHash } from "node:crypto";
import bcrypt from "bcryptjs";
import { and, asc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import { MONEY_PERMS } from "@/lib/domain/permissions";
import { mcpConfig } from "./config";
import type { McpUser } from "./types";

/**
 * CLIENT-SPECIFIC. How this app's own accounts sign in and what they may see.
 * It does not use getSession(): that one falls back to another person of the same role, which must never happen here.
 */

/** Changes when the password changes, so an old connection stops working. Not the hash itself. */
const passwordMark = (hash: string) => createHash("sha256").update(`mcp:${hash}`).digest("base64url").slice(0, 24);

const NOBODY = bcrypt.hashSync("no such account", 10); // compared when the e-mail is unknown, so both answers take as long

export async function signIn(email: string, password: string): Promise<{ user: McpUser; mark: string } | null> {
  const db = await getDb();
  const [st] = await db.select({ id: s.staff.id, hash: s.staff.passwordHash }).from(s.staff)
    .where(and(eq(s.staff.email, email.trim().toLowerCase()), eq(s.staff.isActive, true)));
  const right = await bcrypt.compare(password, st?.hash ?? NOBODY);
  return right && st?.hash ? loadUser(st.id) : null;
}

/** Read fresh on every request: a person who was switched off or lost a permission is out at once. */
export async function loadUser(id: string): Promise<{ user: McpUser; mark: string } | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const db = await getDb();
  const [row] = await db.select({ id: s.staff.id, name: s.staff.fullName, roleId: s.staff.roleId, hash: s.staff.passwordHash, business: s.business })
    .from(s.staff).innerJoin(s.business, eq(s.business.id, s.staff.businessId)).where(and(eq(s.staff.id, id), eq(s.staff.isActive, true)));
  if (!row?.hash) return null;
  const permissions = new Set((await db.select({ p: s.rolePermissions.permission }).from(s.rolePermissions).where(eq(s.rolePermissions.roleId, row.roleId))).map((r) => r.p));
  if (!permissions.has("money.view")) for (const p of MONEY_PERMS) permissions.delete(p); // same rule as the app's own sign-in
  const mine = and(eq(s.branches.businessId, row.business.id), eq(s.branches.isActive, true));
  const allowed = permissions.has("branch.switch") ? mine
    : and(mine, inArray(s.branches.id, db.select({ id: s.staffBranches.branchId }).from(s.staffBranches).where(eq(s.staffBranches.staffId, id))));
  const branches = await db.select({ id: s.branches.id, name: s.branches.name, code: s.branches.code }).from(s.branches).where(allowed).orderBy(asc(s.branches.name));
  return {
    user: { id: row.id, name: row.name, tenantId: row.business.id, tenantName: row.business.name, branches, permissions, currency: row.business.currency, timezone: row.business.timezone },
    mark: passwordMark(row.hash),
  };
}

export const mayConnect = (u: McpUser) => u.branches.length > 0 && mcpConfig.connectPermissions.every((p) => u.permissions.has(p));

/** For the development token only (see auth.ts). */
export async function firstOwner(): Promise<string | null> {
  const [r] = await (await getDb()).select({ id: s.staff.id }).from(s.staff).innerJoin(s.roles, eq(s.roles.id, s.staff.roleId))
    .where(and(eq(s.roles.key, "owner"), eq(s.staff.isActive, true))).orderBy(asc(s.staff.createdAt)).limit(1);
  return r?.id ?? null;
}
