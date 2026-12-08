"use server";

import { headers } from "next/headers";
import { and, desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";

/**
 * Public (no login) helper for the website checkout: does this phone number belong to someone who ordered before?
 * Anyone can type any number, so only a little comes back: the first name and the area (never the house number or the full address).
 * The full address is filled from the customer's own device or from their shared location.
 */
const hits = new Map<string, number[]>();
const LIMIT = 12, WINDOW_MS = 10 * 60_000;

export async function lookupWebsitePhone(phone: string): Promise<{ found: boolean; firstName: string; area: string }> {
  const none = { found: false, firstName: "", area: "" };
  const h = await headers();
  const ip = (h.get("x-forwarded-for") ?? h.get("x-real-ip") ?? "unknown").split(",")[0].trim();
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= LIMIT) return none;
  hits.set(ip, [...recent, now]);
  if (hits.size > 2000) hits.clear();

  const last10 = phone.replace(/\D/g, "").slice(-10);
  if (last10.length < 10) return none;
  const db = await getDb();
  const [c] = await db.select({ id: s.customers.id, name: s.customers.name }).from(s.customers)
    .where(sql`right(regexp_replace(${s.customers.phone}, '\D', '', 'g'), 10) = ${last10}`).limit(1);
  if (!c) return none;
  const [a] = await db.select({ address: s.customerAddresses.address }).from(s.customerAddresses).where(eq(s.customerAddresses.customerId, c.id)).orderBy(desc(s.customerAddresses.lastUsedAt)).limit(1);
  // area only: the last two parts of the address ("…, Model Town, Mianwali"), without anything that has a house number
  const area = (a?.address ?? "").split(/,|،/).map((x) => x.trim()).filter((x) => x && !/\d/.test(x)).slice(-2).join(", ");
  void and;
  return { found: true, firstName: (c.name ?? "").trim().split(/\s+/)[0] ?? "", area };
}
