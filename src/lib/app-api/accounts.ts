import "server-only";
import { createHash, randomInt } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { runtimeEnv } from "@/lib/env";
import { sendNotification } from "@/lib/adapters/notifications";
import { ApiError, readToken } from "./http";

/**
 * Android app accounts live in their own "mobile" schema, NOT in drizzle/ migrations:
 * a migration would make the shop PC refuse to sync until it was updated, and sync only copies "public".
 */
export type Account = { id: string; name: string; email: string; phone: string; birthday: string; password_hash: string; verified: boolean; token_version: number };
/** What an emailed code may be used for: a password reset code can never delete an account. */
export type CodePurpose = "verify" | "reset" | "delete";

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
    // added later: token_version goes up when every phone must sign in again (password reset)
    await db.execute(sql`alter table mobile.accounts add column if not exists token_version int not null default 0, add column if not exists code_purpose text`);
  })().catch((e) => { ready = undefined; throw e; }));
}

const COLUMNS = sql`id, name, email, phone, birthday::text, password_hash, verified, token_version`;
export const findByEmail = async (email: string): Promise<Account | undefined> => (await rows<Account>(sql`select ${COLUMNS} from mobile.accounts where email = ${email}`))[0];

/** The signed-in customer. Fails when the account is gone, or signed out everywhere by a password reset. */
export async function currentAccount(req: Request): Promise<Account> {
  const { accountId, version } = await readToken(req);
  const [a] = await rows<Account>(sql`select ${COLUMNS} from mobile.accounts where id = ${accountId}::uuid`);
  if (!a?.verified || a.token_version !== version) throw new ApiError("Please sign in again", 401);
  return a;
}

const hash = (code: string) => createHash("sha256").update(code).digest("hex");
const hasMailer = () => !!(runtimeEnv("RESEND_API_KEY") && runtimeEnv("MAIL_FROM"));
export const WAIT_FOR_CODE = "A code was just sent. Please wait a minute before asking again.";
const EMAIL: Record<CodePurpose, { subject: string; use: string }> = {
  verify: { subject: "Your CRSP verification code", use: "" },
  reset: { subject: "Reset your CRSP password", use: " Use it in the CRSP app to choose a new password." },
  delete: { subject: "Delete your CRSP account", use: " Entering it deletes your CRSP account." },
};

/** Emails a new 6-digit code (at most one a minute). Without a mail provider, development returns it to the app. */
export async function sendCode(email: string, purpose: CodePurpose = "verify"): Promise<{ devCode?: string }> {
  const mock = !hasMailer();
  if (mock && process.env.NODE_ENV === "production") throw new ApiError("Email sending is not set up yet. Please contact the shop.", 503);
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const updated = await rows(sql`update mobile.accounts set code_hash = ${hash(code)}, code_purpose = ${purpose}, code_tries = 0, code_sent_at = now(), code_expires = now() + interval '15 minutes'
    where email = ${email} and (code_sent_at is null or code_sent_at < now() - interval '60 seconds') returning id`);
  if (!updated.length) throw new ApiError(WAIT_FOR_CODE, 429);
  const { subject, use } = EMAIL[purpose];
  const notYou = purpose === "verify" ? "" : " If you did not ask for this, ignore this email: nothing changes.";
  const r = await sendNotification({ channel: "email", to: email, subject, body: `Your CRSP code is ${code}.${use} It works for 15 minutes.${notYou}` }, `app_${purpose}`);
  if (!r.ok) throw new ApiError("Could not send the email. Please try again.", 502);
  return mock ? { devCode: code } : {};
}

/** Uses up the code: right only for its purpose and only once. Five wrong tries burn it. */
export async function takeCode(email: string, code: string, purpose: CodePurpose): Promise<Account> {
  const [row] = await rows<{ ok: boolean }>(sql`update mobile.accounts set code_tries = code_tries + 1
    where email = ${email} and code_purpose = ${purpose} and code_hash is not null and code_expires > now() and code_tries < 5 returning code_hash = ${hash(code)} as ok`);
  if (!row) throw new ApiError("This code has expired. Ask for a new one.");
  if (!row.ok) throw new ApiError("Wrong code");
  const [a] = await rows<Account>(sql`update mobile.accounts set code_hash = null where email = ${email} and code_hash = ${hash(code)} returning ${COLUMNS}`);
  if (!a) throw new ApiError("This code has expired. Ask for a new one.");
  return a;
}

export const markVerified = async (id: string) => (await rows<Account>(sql`update mobile.accounts set verified = true where id = ${id}::uuid returning ${COLUMNS}`))[0];

/** Also signs out every phone that used the old password. */
export const setPassword = async (id: string, passwordHash: string) =>
  (await rows<Account>(sql`update mobile.accounts set password_hash = ${passwordHash}, token_version = token_version + 1 where id = ${id}::uuid returning ${COLUMNS}`))[0];

/** The account, its link to past orders and the record of emails sent to it. The orders themselves are the shop's accounts and stay. */
export async function deleteAccount(a: Account) {
  await rows(sql`delete from mobile.accounts where id = ${a.id}::uuid`);
  await rows(sql`delete from public.notification_log where recipient = ${a.email} and template in ('app_verify', 'app_reset', 'app_delete')`);
}
