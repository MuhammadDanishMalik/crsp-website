import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { AiError, answer } from "@/lib/ai/agent";
import type { StreamEvent } from "@/lib/ai/steps";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const MAX_BODY = 5 * 1024 * 1024;
const body = z.object({
  turns: z.array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().max(8000) })).min(1).max(20),
  images: z.array(z.string().max(1_600_000).regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/)).max(3).default([]),
  file: z.object({ name: z.string().max(120), text: z.string().max(30_000) }).nullable().default(null),
}).refine((b) => b.turns.at(-1)!.role === "user" && (b.turns.at(-1)!.text.trim() || b.images.length || b.file));

const no = (error: string, status: number) => Response.json({ ok: false, error }, { status });

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return no("Sign in again", 401);
  if (session.kind !== "admin" && !session.can("dashboard.view")) return no("Not allowed", 403); // same rule as the admin pages
  if (!req.headers.get("content-type")?.startsWith("application/json")) return no("Bad request", 415);
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) return no("The photos are too big", 413);
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return no("Type a question, or send a smaller photo or file", 400);
  // One JSON object per line: every place it reads is shown at once, the answer comes last.
  const { turns, images, file } = parsed.data;
  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(ctl) {
      const tell = (e: StreamEvent) => { try { ctl.enqueue(enc.encode(`${JSON.stringify(e)}\n`)); } catch { /* the page was closed */ } };
      try {
        tell({ t: "done", ...(await answer(session, turns, images, file, tell)) });
      } catch (e) {
        if (!(e instanceof AiError)) console.error("[ai]", e);
        tell({ t: "error", error: e instanceof AiError ? e.message : "Something went wrong" });
      }
      try { ctl.close(); } catch { /* already closed */ }
    },
  });
  return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store, no-transform", "x-accel-buffering": "no" } }); // the last one: nginx must not hold the lines back
}
