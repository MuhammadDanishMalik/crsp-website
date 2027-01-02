"use server";

import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { headers } from "next/headers";

/**
 * Public (no login): the website customer's payment screenshot.
 * Screenshots are stored like other uploads and can only be opened by signed-in staff (/api/uploads/…).
 */
const UPLOAD_DIR = path.join(process.env["CRSP_DATA_DIR"] ?? path.join(process.cwd(), ".data"), "uploads");
const hits = new Map<string, number[]>();

async function allowed(kind: string, limit: number, windowMs: number) {
  const h = await headers();
  const ip = (h.get("x-forwarded-for") ?? h.get("x-real-ip") ?? "unknown").split(",")[0].trim();
  const key = `${kind}:${ip}`, now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= limit) return false;
  hits.set(key, [...recent, now]);
  if (hits.size > 5000) hits.clear();
  return true;
}

/** Real image bytes only (the type the browser claims is not trusted). */
function imageExt(b: Buffer): string | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return "webp";
  return null;
}

export async function uploadPaymentProof(form: FormData): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  if (!(await allowed("proof", 8, 60 * 60_000))) return { ok: false, error: "Too many uploads. Please try again later or send the screenshot on WhatsApp." };
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return { ok: false, error: "Choose the screenshot" };
  if (file.size > 3 * 1024 * 1024) return { ok: false, error: "The picture is too big (over 3 MB)" };
  const buf = Buffer.from(await file.arrayBuffer());
  const ext = imageExt(buf);
  if (!ext) return { ok: false, error: "Please choose a picture (JPG or PNG)" };
  await fs.mkdir(UPLOAD_DIR, { recursive: true });
  const name = `${crypto.randomUUID()}.${ext}`;
  await fs.writeFile(path.join(UPLOAD_DIR, name), buf);
  return { ok: true, url: `/api/uploads/${name}` };
}
