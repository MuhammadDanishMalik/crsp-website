import { z } from "zod";
import { guard } from "@/lib/actions/_guard";
import { decide } from "@/lib/ai/proposals";
import { getSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";
const body = z.object({ id: z.string().uuid(), approve: z.boolean() });

/** The person's Approve / Reject. The AI has no way to reach this: it only ever gets the tools in lib/ai/tools.ts. */
export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return Response.json({ ok: false, error: "Sign in again" }, { status: 401 });
  if (session.kind !== "admin" && !session.can("dashboard.view")) return Response.json({ ok: false, error: "Not allowed" }, { status: 403 });
  if (!req.headers.get("content-type")?.startsWith("application/json")) return Response.json({ ok: false, error: "Bad request" }, { status: 415 });
  const v = body.safeParse(await req.json().catch(() => null));
  if (!v.success) return Response.json({ ok: false, error: "Bad request" }, { status: 400 });
  return Response.json(await guard(() => decide(session, v.data.id, v.data.approve)));
}
