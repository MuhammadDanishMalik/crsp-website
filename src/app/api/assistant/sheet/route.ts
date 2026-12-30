import { sheet, sheetNeeds, type Sheet } from "@/lib/ai/missing";
import { getSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

/** A CSV to fill in and send back in the chat: the shop's own names, with the figures left empty. */
export async function GET(req: Request) {
  const session = await getSession(), what = new URL(req.url).searchParams.get("what") as Sheet;
  if (!session) return new Response("Sign in again", { status: 401 });
  if (!Object.hasOwn(sheetNeeds, what)) return new Response("Not found", { status: 404 });
  if ((session.kind !== "admin" && !session.can("dashboard.view")) || !sheetNeeds[what].every((p) => session.can(p))) return new Response("Not allowed", { status: 403 });
  return new Response(await sheet(session, what), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="crsp-${what}.csv"`, "cache-control": "no-store" } });
}
