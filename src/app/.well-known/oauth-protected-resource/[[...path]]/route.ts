import { issuerUrl, mcpConfig, notFound, offReason, resourceUrl } from "@/mcp/config";

/** Tells Claude where to sign in (RFC 9728). Asked with and without the path of the MCP server. */
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ path?: string[] }> }) {
  const path = (await params).path;
  if (offReason() || (path && `/${path.join("/")}` !== mcpConfig.mcpPath)) return notFound();
  const { generateProtectedResourceMetadata } = await import("mcp-handler");
  const body = generateProtectedResourceMetadata({ authServerUrls: [issuerUrl()], resourceUrl: resourceUrl(), additionalMetadata: { scopes_supported: [mcpConfig.scope], bearer_methods_supported: ["header"], resource_name: mcpConfig.appName } });
  return Response.json(body, { headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=300" } });
}
export const OPTIONS = async () => (offReason() ? notFound() : (await import("mcp-handler")).metadataCorsOptionsRequestHandler()());
