import "server-only";
import type { AuthInfo } from "@modelcontextprotocol/server";
import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { connectionOf, userOf, verifyToken } from "./auth";
import { changeToolsFor, type Caller, type ChangeTool } from "./changes";
import { mcpConfig, notFound, offReason, publicOrigin } from "./config";
import { withData } from "./data-access";
import { logCall } from "./oauth/store";
import type { Tool } from "./tool";
import { TOOLS } from "./tools";
import { McpToolError, type McpUser } from "./types";

export const toolsFor = (user: McpUser) => TOOLS.filter((t) => mcpConfig.tools.includes(t.name) && t.needs.every((p) => user.permissions.has(p)));

/* One server process, so memory is enough for the rate limit. */
const calls = new Map<string, number[]>();
function overLimit(key: string, most: number): boolean {
  const now = Date.now(), recent = (calls.get(key) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= most) { calls.set(key, recent); return true; }
  calls.set(key, [...recent, now]);
  return false;
}
/** For tests. */
export const resetLimits = () => calls.clear();

type Answer = { summary: string; data: Record<string, unknown> };
/** One reading tool: only through the read-only data layer. */
export const callTool = (tool: Tool, user: McpUser, input: unknown, clientId: string) => run(tool, user, clientId, () => withData(user, (d) => tool.run(d, input as never)));
/** One step of a change (src/mcp/changes). */
export const callChange = (tool: ChangeTool, who: Caller, input: unknown, clientId: string) => run(tool, who.user, clientId, () => {
  if (!tool.readOnly && overLimit(`change:${who.user.id}`, mcpConfig.limits.changesPerMinute)) throw new McpToolError("Too many changes at once. Wait a minute.", "rate_limited");
  return tool.run(who, input as Record<string, unknown>);
});

/** Runs one tool for one person: rate limit, permission, log line, safe errors. */
async function run(tool: Pick<Tool, "name" | "needs">, user: McpUser, clientId: string, work: () => Promise<Answer>) {
  const start = performance.now();
  let code: string | undefined;
  try {
    if (overLimit(user.id, mcpConfig.limits.callsPerMinute)) throw new McpToolError("Too many requests. Wait a minute and try again.", "rate_limited");
    if (!tool.needs.every((p) => user.permissions.has(p))) throw new McpToolError("This account may not use this tool.", "not_allowed");
    const { summary, data } = await work();
    const structuredContent = { ...data, currency: user.currency, timezone: user.timezone };
    // the JSON is also sent as text, for clients that do not read structuredContent
    return { content: [{ type: "text" as const, text: summary }, { type: "text" as const, text: JSON.stringify(structuredContent) }], structuredContent };
  } catch (e) {
    const known = e instanceof McpToolError;
    code = known ? e.code : "error";
    if (!known) console.error(`[mcp] ${tool.name}:`, (e as { cause?: Error }).cause?.message ?? (e as Error).message); // the server's own log, not the answer
    return { isError: true as const, content: [{ type: "text" as const, text: known ? e.message : "Something went wrong. Try again, or ask for less at once." }] };
  } finally {
    logCall({ userId: user.id, tenantId: user.tenantId, clientId, tool: tool.name, ms: performance.now() - start, ok: !code, code }).catch((e) => console.error("[mcp] log:", (e as Error).message));
  }
}

/** A server made for this person: it lists only the tools they may use. */
const serve = (req: Request) => {
  const auth = (req as Request & { auth?: AuthInfo }).auth, user = userOf(auth);
  if (!auth || !user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const { connection, mayChange } = connectionOf(auth);
  return createMcpHandler((server) => {
    for (const t of toolsFor(user)) {
      server.registerTool(t.name, {
        title: t.title, description: t.description, inputSchema: t.input,
        annotations: { title: t.title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      }, (input: unknown) => callTool(t, user, input, auth.clientId));
    }
    // "read-only" on the prepare_ tools is meant: nothing of the business changes. The one that saves is marked as such, so Claude asks the person first.
    if (mayChange) for (const t of changeToolsFor(user)) {
      server.registerTool(t.name, {
        title: t.title, description: t.description, inputSchema: t.input,
        annotations: { title: t.title, readOnlyHint: t.readOnly, destructiveHint: !t.readOnly, idempotentHint: true, openWorldHint: false },
      }, (input: unknown) => callChange(t, { user, connection }, input, auth.clientId));
    }
  }, { serverInfo: mcpConfig.serverInfo, instructions: mcpConfig.instructions + (mayChange ? mcpConfig.changeInstructions : mcpConfig.readOnlyInstructions), telemetry: false })(req);
};

export async function mcpHttp(req: Request): Promise<Response> {
  if (offReason()) return notFound(); // the route says why
  return withMcpAuth(serve, verifyToken, { required: true, requiredScopes: [mcpConfig.scope], resourceUrl: publicOrigin()!, resourceMetadataPath: `/.well-known/oauth-protected-resource${mcpConfig.mcpPath}` })(req);
}
