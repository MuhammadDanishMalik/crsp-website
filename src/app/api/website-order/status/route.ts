import { websiteReceipt } from "@/lib/queries/website-receipt";

export const dynamic = "force-dynamic";

// Many phones share one address on mobile data, so the limit is generous; the id cannot be guessed anyway.
const hits = new Map<string, number[]>();
const LIMIT = 3000, WINDOW_MS = 60 * 60_000;

/** The customer's own order. The id travels in the body, so it is not written into web server logs. */
export async function POST(req: Request) {
  const ip = (req.headers.get("x-forwarded-for") ?? req.headers.get("x-real-ip") ?? "unknown").split(",")[0].trim();
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  const headers = { "Cache-Control": "no-store" };
  if (recent.length >= LIMIT) return Response.json({ error: "busy" }, { status: 429, headers });
  if (hits.size > 5000) hits.clear();
  hits.set(ip, [...recent, now]);

  const body = (await req.json().catch(() => null)) as { id?: unknown } | null;
  try {
    const receipt = await websiteReceipt(body?.id);
    return Response.json(receipt ? { found: true, receipt } : { found: false }, { headers });
  } catch (e) {
    console.error(e);
    return Response.json({ error: "unavailable" }, { status: 503, headers }); // never "not found" when we simply could not look
  }
}
