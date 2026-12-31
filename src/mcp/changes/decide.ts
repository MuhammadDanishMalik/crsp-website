import "server-only";
import { z } from "zod";
import { createToken, SESSION } from "@/lib/auth/session";
import { McpToolError } from "../types";

const answer = z.object({ ok: z.boolean(), message: z.string().optional(), error: z.string().optional() });

/**
 * Presses "Approve" for this person at the app's own address (/api/assistant/decide), on this same server, with a session of 30 seconds.
 * So the app's sign-in, permissions, rules and audit log all apply unchanged. The session never leaves this computer.
 */
export async function decideAs(staffId: string, branchId: string, proposalId: string): Promise<z.infer<typeof answer>> {
  const session = await createToken({ sid: staffId, bid: branchId, kind: "admin" }, "30s");
  try {
    const res = await fetch(`http://127.0.0.1:${process.env.PORT || 3000}/api/assistant/decide`, {
      method: "POST", headers: { "content-type": "application/json", cookie: `${SESSION}=${session}` }, body: JSON.stringify({ id: proposalId, approve: true }),
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(60_000),
    });
    return answer.parse(await res.json());
  } catch (e) {
    console.error("[mcp] decide:", (e as Error).message);
    throw new McpToolError("It is not certain whether this was saved. Look at the data before you try again.");
  }
}
