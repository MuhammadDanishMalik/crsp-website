import "server-only";
import { createHash } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import type { Adapter, AdapterPayload } from "oidc-provider";
import { getDb } from "@/lib/db/client";
import { mcpConfig } from "../config";

/**
 * Connections, tokens and the call log. They live in their own "mcp" schema, NOT in the app's migrations: the shop PC
 * refuses to sync when the number of migrations differs, and sync only copies "public".
 * Codes and refresh tokens are stored as SHA-256 only, so a copy of the database does not open a connection.
 */
export async function rows<T>(query: SQL): Promise<T[]> {
  await ready();
  const r = (await (await getDb()).execute(query)) as unknown as { rows?: T[] } | T[];
  return Array.isArray(r) ? r : (r.rows ?? []);
}

const g = globalThis as unknown as { __mcpStore?: Promise<void> };
function ready() {
  return (g.__mcpStore ??= (async () => {
    const db = await getDb();
    for (const q of [
      sql`create schema if not exists mcp`,
      sql`create table if not exists mcp.oauth (model text not null, id text not null, payload jsonb not null, grant_id text, uid text,
        consumed_at timestamptz, expires_at timestamptz, primary key (model, id))`,
      sql`create index if not exists oauth_grant on mcp.oauth (grant_id)`,
      sql`create index if not exists oauth_expires on mcp.oauth (expires_at)`,
      sql`create table if not exists mcp.connections (id text primary key, user_id uuid not null, tenant_id uuid not null, client_id text not null, client_name text not null,
        password_mark text not null, created_at timestamptz not null default now(), last_used_at timestamptz, expires_at timestamptz not null)`,
      sql`alter table mcp.connections add column if not exists may_change boolean not null default false`, // the person ticked "let Claude make changes"
      sql`create table if not exists mcp.changes (id uuid primary key, connection_id text not null, user_id uuid not null, branch_id uuid not null, confirm text not null, at timestamptz not null default now())`,
      sql`create table if not exists mcp.tool_calls (id bigint generated always as identity primary key, at timestamptz not null default now(), user_id uuid, tenant_id uuid,
        client_id text, tool text not null, ms integer not null, ok boolean not null, error_code text)`,
      sql`create index if not exists tool_calls_at on mcp.tool_calls (at)`,
    ]) await db.execute(q);
  })().catch((e) => { g.__mcpStore = undefined; throw e; }));
}

export const hash = (value: string) => createHash("sha256").update(value).digest("base64url");
const SECRET = new Set(["AuthorizationCode", "RefreshToken", "AccessToken", "Grant"]); // the id is the secret (or leads to it): never written down

export class SqlAdapter implements Adapter {
  constructor(private model: string) {}
  private key(id: string) { return SECRET.has(this.model) ? hash(id) : id; }

  async upsert(id: string, payload: AdapterPayload, expiresIn: number) {
    const body: AdapterPayload = { ...payload };
    if (SECRET.has(this.model)) delete body.jti;
    const expires = expiresIn ? new Date(Date.now() + expiresIn * 1000).toISOString() : null;
    await rows(sql`insert into mcp.oauth (model, id, payload, grant_id, uid, expires_at)
      values (${this.model}, ${this.key(id)}, ${JSON.stringify(body)}::text::jsonb, ${payload.grantId ? hash(payload.grantId) : null}, ${payload.uid ?? null}, ${expires}::timestamptz)
      on conflict (model, id) do update set payload = excluded.payload, grant_id = excluded.grant_id, uid = excluded.uid, expires_at = excluded.expires_at`);
    if (this.model === "Interaction") await tidy();
  }
  private async one(where: SQL, id?: string): Promise<AdapterPayload | undefined> {
    const [r] = await rows<{ payload: AdapterPayload | string; consumed: number | string | null }>(sql`select payload, extract(epoch from consumed_at)::bigint as consumed
      from mcp.oauth where model = ${this.model} and ${where} and (expires_at is null or expires_at > now())`);
    if (!r) return undefined;
    const p = (typeof r.payload === "string" ? JSON.parse(r.payload) : r.payload) as AdapterPayload;
    return { ...p, ...(id && SECRET.has(this.model) ? { jti: id } : {}), ...(r.consumed ? { consumed: Number(r.consumed) } : {}) };
  }
  find(id: string) { return this.one(sql`id = ${this.key(id)}`, id); }
  findByUid(uid: string) { return this.one(sql`uid = ${uid}`); }
  async findByUserCode() { return undefined; } // the device flow is off
  async consume(id: string) { await rows(sql`update mcp.oauth set consumed_at = now() where model = ${this.model} and id = ${this.key(id)}`); }
  async destroy(id: string) {
    await rows(sql`delete from mcp.oauth where model = ${this.model} and id = ${this.key(id)}`);
    if (this.model === "Grant") await rows(sql`delete from mcp.connections where id = ${hash(id)}`);
  }
  /** Called when a used refresh token or code turns up again: it may be stolen, so the whole connection ends. */
  async revokeByGrantId(grantId: string) { await endConnection(hash(grantId)); }
}

/* ───── connections ───── */
export type Connection = { id: string; user_id: string; client_id: string; client_name: string; password_mark: string; created_at: string; last_used_at: string | null; expires_at: string; may_change: boolean };

export async function saveConnection(c: { grantId: string; userId: string; tenantId: string; clientId: string; clientName: string; mark: string; mayChange?: boolean }) {
  await rows(sql`insert into mcp.connections (id, user_id, tenant_id, client_id, client_name, password_mark, may_change, expires_at)
    values (${hash(c.grantId)}, ${c.userId}::uuid, ${c.tenantId}::uuid, ${c.clientId}, ${c.clientName.slice(0, 80)}, ${c.mark}, ${c.mayChange ?? false}, now() + make_interval(secs => ${mcpConfig.limits.connectionSeconds}))`);
}
/** The live connection behind a token, or undefined when it was revoked or has ended. */
export async function findConnection(id: string): Promise<Connection | undefined> {
  return (await rows<Connection>(sql`select c.id, c.user_id::text, c.client_id, c.client_name, c.password_mark, c.created_at::text, c.last_used_at::text, c.expires_at::text, c.may_change from mcp.connections c
    where c.id = ${id} and c.expires_at > now() and exists (select 1 from mcp.oauth o where o.model = 'Grant' and o.id = c.id)`))[0];
}
export async function touchConnection(id: string) {
  await rows(sql`update mcp.connections set last_used_at = now() where id = ${id} and (last_used_at is null or last_used_at < now() - interval '1 minute')`);
}
export async function listConnections(userId: string) {
  return rows<Connection>(sql`select id, user_id::text, client_id, client_name, password_mark, created_at::text, last_used_at::text, expires_at::text, may_change from mcp.connections
    where user_id = ${userId}::uuid and expires_at > now() order by created_at desc`);
}
export async function endConnection(id: string, ofUser?: string): Promise<boolean> {
  const mine = ofUser ? sql`and user_id = ${ofUser}::uuid` : sql``;
  const gone = await rows(sql`delete from mcp.connections where id = ${id} ${mine} returning id`);
  if (ofUser && !gone.length) return false;
  await rows(sql`delete from mcp.oauth where grant_id = ${id} or (model = 'Grant' and id = ${id})`);
  return gone.length > 0;
}

/** Changes on or off for a connection of this person. */
export async function setMayChange(id: string, ofUser: string, on: boolean) {
  await rows(sql`update mcp.connections set may_change = ${on} where id = ${id} and user_id = ${ofUser}::uuid`);
}

/* ───── prepared changes: which connection prepared it, and the text the person has to see ───── */
export async function saveChange(c: { id: string; connection: string; userId: string; branchId: string; confirm: string }) {
  await rows(sql`insert into mcp.changes (id, connection_id, user_id, branch_id, confirm) values (${c.id}::uuid, ${c.connection}, ${c.userId}::uuid, ${c.branchId}::uuid, ${c.confirm})`);
}
export async function findChange(id: string, connection: string, userId: string) {
  return (await rows<{ branch_id: string; confirm: string }>(sql`select branch_id::text, confirm from mcp.changes where id = ${id}::uuid and connection_id = ${connection} and user_id = ${userId}::uuid`))[0];
}

/* ───── log ───── */
export async function logCall(c: { userId: string; tenantId: string; clientId: string; tool: string; ms: number; ok: boolean; code?: string }) {
  await rows(sql`insert into mcp.tool_calls (user_id, tenant_id, client_id, tool, ms, ok, error_code)
    values (${c.userId}::uuid, ${c.tenantId}::uuid, ${c.clientId}, ${c.tool}, ${Math.round(c.ms)}, ${c.ok}, ${c.code ?? null})`);
}

/** Runs when someone starts to connect: no timer needed. */
async function tidy() {
  await rows(sql`delete from mcp.oauth where expires_at < now()`);
  await rows(sql`delete from mcp.connections where expires_at < now()`);
  await rows(sql`delete from mcp.changes where at < now() - interval '1 day'`);
  await rows(sql`delete from mcp.tool_calls where at < now() - make_interval(days => ${mcpConfig.limits.logDays})`);
}
