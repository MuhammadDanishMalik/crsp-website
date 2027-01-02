import { placeWebsiteOrder } from "@/lib/actions/orders";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * The website checkout (no login). A plain address instead of a server action: it keeps the same name after a deploy,
 * the browser can give up on it after a time limit, and it never blocks the status check behind it.
 * Only JSON is accepted, so another website cannot post an order from a visitor's browser.
 */
export async function POST(req: Request) {
  if (!req.headers.get("content-type")?.startsWith("application/json")) return Response.json({ ok: false, error: "Wrong request" }, { status: 415 });
  const body: unknown = await req.json().catch(() => null);
  const r = await placeWebsiteOrder(body);
  // only what the customer needs: never the internal parts of a sale
  return Response.json(r.ok ? { ok: true, orderNo: r.orderNo, total: r.total } : r, { headers: { "Cache-Control": "no-store" } });
}
