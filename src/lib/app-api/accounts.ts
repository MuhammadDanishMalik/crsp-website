import "server-only";
import { createHash, randomInt } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { runtimeEnv } from "@/lib/env";
import { sendNotification } from "@/lib/adapters/notifications";
import { ApiError } from "./http";

/**
 * Android app accounts live in their own "mobile" schema, NOT in drizzle/ migrations:
 * a migration would make the shop PC refuse to sync until it was updated, and sync only copies "public".
 */
export type Account = { id: string; name: string; email: string; phone: string; birthday: string; password_hash: string; verified: boolean };

export async function rows<T>(query: SQL): Promise<T[]> {
  await ensureTables();
  const r = (await (await getDb()).execute(query)) as unknown as { rows?: T[] } | T[];
  return Array.isArray(r) ? r : (r.rows ?? []);
}

let ready: Promise<void> | undefined;
function ensureTables() {
  return (ready ??= (async () => {
    const db = await getDb();
    await db.execute(sql`create schema if not exists mobile`);
    await db.execute(sql`create table if not exists mobile.accounts (
      id uuid primary key default gen_random_uuid(), name text not null, email text not null unique, phone text not null,
      birthday date not null, password_hash text not null, verified boolean not null default false,
      code_hash text, code_expires timestamptz, code_sent_at timestamptz, code_tries int not null default 0,
      created_at timestamptz not null default now())`);
    await db.execute(sql`create table if not exists mobile.orders (
      order_id uuid primary key, account_id uuid not null references mobile.accounts(id) on delete cascade, created_at timestamptz not null default now())`);
  })().catch((e) => { ready = undefined; throw e; }));
}

export const findByEmail = async (email: string) => (await rows<Account>(sql`select id, name, email, phone, birthday::text, password_hash, verified from mobile.accounts where email = ${email}`))[0];
export const findById = async (id: string) => (await rows<Account>(sql`select id, name, email, phone, birthday::text, password_hash, verified from mobile.accounts where id = ${id}::uuid`))[0];

const hash = (code: string) => createHash("sha256").update(code).digest("hex");
const hasMailer = () => !!(runtimeEnv("RESEND_API_KEY") && runtimeEnv("MAIL_FROM"));

/** Emails a new 6-digit code (at most one a minute). Without a mail provider, development returns it to the app. */
export async function sendCode(email: string): Promise<{ devCode?: string }> {
  const mock = !hasMailer();
  if (mock && process.env.NODE_ENV === "production") throw new ApiError("Email sending is not set up yet. Please contact the shop.", 503);
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const updated = await rows(sql`update mobile.accounts set code_hash = ${hash(code)}, code_tries = 0, code_sent_at = now(), code_expires = now() + interval '15 minutes'
    where email = ${email} and (code_sent_at is null or code_sent_at < now() - interval '60 seconds') returning id`);
  if (!updated.length) throw new ApiError("A code was just sent. Please wait a minute before asking again.", 429);
  const r = await sendNotification({ channel: "email", to: email, subject: "Your CRSP verification code", body: `Your CRSP code is ${code}. It works for 15 minutes.` }, "app_verify");
  if (!r.ok) throw new ApiError("Could not send the email. Please try again.", 502);
  return mock ? { devCode: code } : {};
}

/** Right code → account becomes verified. Five wrong tries burn the code. */
export async function checkCode(email: string, code: string): Promise<Account> {
  const [row] = await rows<{ ok: boolean }>(sql`update mobile.accounts set code_tries = code_tries + 1
    where email = ${email} and code_hash is not null and code_expires > now() and code_tries < 5 returning code_hash = ${hash(code)} as ok`);
  if (!row) throw new ApiError("This code has expired. Ask for a new one.");
  if (!row.ok) throw new ApiError("Wrong code");
  await rows(sql`update mobile.accounts set verified = true, code_hash = null where email = ${email}`);
  return (await findByEmail(email))!;
}
