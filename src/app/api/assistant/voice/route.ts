import { getSession } from "@/lib/auth/session";
import { AiError } from "@/lib/ai/provider";
import { hear, MAX_AUDIO } from "@/lib/ai/voice";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const no = (error: string, status: number) => Response.json({ ok: false, error }, { status });

/** A short recording in, its words out. Asks nothing and changes nothing. */
export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return no("Sign in again", 401);
  if (session.kind !== "admin" && !session.can("dashboard.view")) return no("Not allowed", 403);
  const type = req.headers.get("content-type") ?? "";
  if (!type.startsWith("audio/")) return no("Bad request", 415); // not a type a form on another site can send
  if (Number(req.headers.get("content-length") ?? 0) > MAX_AUDIO) return no("The recording is too long", 413);
  const data = await req.arrayBuffer();
  if (!data.byteLength || data.byteLength > MAX_AUDIO) return no("The recording is empty or too long", 400);
  try { return Response.json({ ok: true, text: await hear(session, new Blob([data], { type })) }); }
  catch (e) { if (!(e instanceof AiError)) console.error("[ai] voice", e); return no(e instanceof AiError ? e.message : "Something went wrong", 502); }
}
