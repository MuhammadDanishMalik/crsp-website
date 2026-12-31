import { notFound, offReason } from "@/mcp/config";

/** Sign-in for the MCP connector (src/mcp/oauth): metadata, authorize, token, revocation and the "allow" page. Loaded only when it is switched on. */
export const dynamic = "force-dynamic";
const handle = async (req: Request) => (offReason() ? notFound() : (await import("@/mcp/oauth/adapter")).oauthRoute(req));
export { handle as GET, handle as POST, handle as OPTIONS };
