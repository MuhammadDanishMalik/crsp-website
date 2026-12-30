import "server-only";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import { cached } from "@/lib/realtime/menu-cache";

/**
 * What the owner changed about the look of the website: photos of single items, and which items stand under "Popular".
 * Kept as rows of the audit log that only the website writes, so the shop PC's copy of the menu can never overwrite them.
 */
export type Look = { photos: Record<string, string>; picks: string[] };
export const LOOK = "website_look", PHOTO = "website.photo", PICKS = "website.popular";
const DIR = path.join(process.env["CRSP_DATA_DIR"] ?? path.join(process.cwd(), ".data"), "uploads");
export const PHOTO_NAME = /^[0-9a-f-]{36}\.(jpg|png|webp)$/;

export const siteLook = (): Promise<Look> => cached("look", async () => {
  const look: Look = { photos: {}, picks: [] };
  try {
    const db = await getDb(), rows = await db.select({ action: s.auditLogs.action, id: s.auditLogs.entityId, after: s.auditLogs.after }).from(s.auditLogs).where(eq(s.auditLogs.entity, LOOK)).orderBy(desc(s.auditLogs.createdAt)).limit(1000);
    const seen = new Set<string>(); // newest first: the first word on an item is the last one spoken
    for (const r of rows) {
      const key = r.action === PICKS ? PICKS : String(r.id);
      if (seen.has(key)) continue;
      seen.add(key);
      if (r.action === PICKS) look.picks = (r.after as { ids?: string[] }).ids ?? [];
      else if (r.action === PHOTO && (r.after as { photo?: string }).photo) look.photos[key] = (r.after as { photo: string }).photo;
    }
  } catch (e) { console.error("[site] look", e); } // the website never waits for this: its own photos stay
  return look;
});

/** Keeps a photo from the chat on the server's disk. It is what it says it is, or it is refused. */
export async function keepPhoto(dataUrl: string): Promise<string | null> {
  const b = Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64");
  const ext = b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? "jpg" : b.subarray(0, 8).toString("hex") === "89504e470d0a1a0a" ? "png" : b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WEBP" ? "webp" : null;
  if (!ext || b.length < 2_000) return null;
  const name = `${randomUUID()}.${ext}`;
  await fs.mkdir(DIR, { recursive: true });
  await fs.writeFile(path.join(DIR, name), b);
  return name;
}
export const readPhoto = (name: string) => fs.readFile(path.join(DIR, name));
