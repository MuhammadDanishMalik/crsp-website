import { notFound, offReason } from "@/mcp/config";

/** The MCP server Claude connects to (src/mcp, docs/MCP.md). Read-only. Loaded only when it is switched on: the shop app never pays for it. */
export const dynamic = "force-dynamic";
const handle = async (req: Request) => {
  const why = offReason();
  if (why) { if (why !== "shop app") console.warn(`[mcp] off: ${why}`); return notFound(); }
  return (await import("@/mcp/server")).mcpHttp(req);
};
export { handle as GET, handle as POST, handle as DELETE };
