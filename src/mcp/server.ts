import "server-only";
import type { AuthInfo } from "@modelcontextprotocol/server";
import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { userOf, verifyToken } from "./auth";
import { mcpConfig, notFound, offReason, publicOrigin } from "./config";
import { withData } from "./data-access";
import { logCall } from "./oauth/store";
import type { Tool } from "./tool";
import { TOOLS } from "./tools";
import { McpToolError, type McpUser } from "./types";

export const toolsFor = (user: McpUser) => TOOLS.filter((t) => mcpConfig.tools.includes(t.name) && t.needs.every((p) => user.permissions.has(p)));

/* One server process, so memory is enough for the rate limit. */
const calls = new Map<string, number[]>();
function overLimit(userId: string): boolean {
  const now = Date.now(), recent = (calls.get(userId) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= mcpConfig.limits.callsPerMinute) { calls.set(userId, recent); return true; }
  calls.set(userId, [...recent, now]);
  return false;
}
/** For tests. */
export const resetLimits = () => calls.clear();

/** Runs one tool for one person: rate limit, read-only data, log line, safe errors. */
export async function callTool(tool: Tool, user: McpUser, input: unknown, clientId: string) {
  const start = performance.now();
  let code: string | undefined;
  try {
    if (overLimit(user.id)) throw new McpToolError("Too many requests. Wait a minute and try again.", "rate_limited");
    if (!tool.needs.every((p) => user.permissions.has(p))) throw new McpToolError("This account may not use this tool.", "not_allowed");
    const { summary, data } = await withData(user, (d) => tool.run(d, input as never));
    const structuredContent = { ...data, currency: user.currency, timezone: user.timezone };
    // the JSON is also sent as text, for clients that do not read structuredContent
    return { content: [{ type: "text" as const, text: summary }, { type: "text" as const, text: JSON.stringify(structuredContent) }], structuredContent };
  } catch (e) {
    const known = e instanceof McpToolError;
    code = known ? e.code : "error";
    if (!known) console.error(`[mcp] ${tool.name}:`, (e as { cause?: Error }).cause?.message ?? (e as Error).message); // the server's own log, not the answer
    return { isError: true as const, content: [{ type: "text" as const, text: known ? e.message : "Something went wrong while reading the data. Try again, or ask for less at once." }] };
  } finally {
    logCall({ userId: user.id, tenantId: user.tenantId, clientId, tool: tool.name, ms: performance.now() - start, ok: !code, code }).catch((e) => console.error("[mcp] log:", (e as Error).message));
  }
}

/** A server made for this person: it lists only the tools they may use. */
const serve = (req: Request) => {
  const auth = (req as Request & { auth?: AuthInfo }).auth, user = userOf(auth);
  if (!auth || !user) return Response.json({ error: "Not signed in" }, { status: 401 });
  return createMcpHandler((server) => {
    for (const t of toolsFor(user)) {
      server.registerTool(t.name, {
        title: t.title, description: t.description, inputSchema: t.input,
        annotations: { title: t.title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      }, (input: unknown) => callTool(t, user, input, auth.clientId));
    }
  }, { serverInfo: mcpConfig.serverInfo, instructions: mcpConfig.instructions, telemetry: false })(req);
};

export async function mcpHttp(req: Request): Promise<Response> {
  if (offReason()) return notFound(); // the route says why
  return withMcpAuth(serve, verifyToken, { required: true, requiredScopes: [mcpConfig.scope], resourceUrl: publicOrigin()!, resourceMetadataPath: `/.well-known/oauth-protected-resource${mcpConfig.mcpPath}` })(req);
}
