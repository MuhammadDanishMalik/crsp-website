import "server-only";
import Provider, { errors, type Configuration, interactionPolicy } from "oidc-provider";
import { loadUser, mayConnect } from "../accounts";
import { issuerUrl, mcpConfig, resourceUrl } from "../config";
import { keys } from "./keys";
import { errorPage } from "./pages";
import { findConnection, hash, SqlAdapter } from "./store";

/**
 * The sign-in server that Claude talks to: `oidc-provider` (OpenID certified, MIT), with this app's accounts behind it.
 * Client ID Metadata Documents are still marked experimental there (`ack`), so its version is pinned in package.json.
 */
const isAllowedRedirect = (uri: string) => {
  if (mcpConfig.redirects.exact.includes(uri)) return true;
  try {
    const u = new URL(uri);
    return mcpConfig.redirects.loopback && u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  } catch { return false; }
};
const isAllowedClient = (id: string) => { try { const u = new URL(id); return u.protocol === "https:" && !u.port && mcpConfig.clientHosts.includes(u.hostname); } catch { return false; } };

/** Still the same person, still allowed, and the connection was not revoked or made with an old password. */
export async function stillValid(userId: string, grantHash: string) {
  const [found, link] = await Promise.all([loadUser(userId), findConnection(grantHash)]);
  return found && link && link.user_id === userId && link.password_mark === found.mark && mayConnect(found.user) ? { user: found.user, link } : null;
}

/** The sign-in page every time. Without this the library lets a browser that connected minutes ago through silently. */
function alwaysAsk() {
  const policy = interactionPolicy.base(), { Check } = interactionPolicy;
  policy.get("login")!.checks.add(new Check("always_ask", "The password is asked for every connection", (ctx) => (ctx.oidc.result?.login ? Check.NO_NEED_TO_PROMPT : Check.REQUEST_PROMPT)));
  return policy;
}

function build(): Provider {
  const { jwk, cookieSecret } = keys(), L = mcpConfig.limits;
  const configuration: Configuration = {
    adapter: SqlAdapter,
    jwks: { keys: [jwk as never] },
    cookies: { keys: [cookieSecret], names: { interaction: "mcp_interaction", resume: "mcp_resume", session: "mcp_session" }, long: { signed: true, httpOnly: true, sameSite: "lax", path: mcpConfig.oauthPath }, short: { signed: true, httpOnly: true, sameSite: "lax" } },
    clientAuthMethods: ["none"], // Claude is a public client: PKCE protects the code
    clientDefaults: { id_token_signed_response_alg: "ES256" },
    responseTypes: ["code"],
    scopes: ["openid"],
    pkce: { required: () => true },
    features: {
      devInteractions: { enabled: false },
      dPoP: { enabled: false },
      pushedAuthorizationRequests: { enabled: false },
      rpInitiatedLogout: { enabled: false },
      userinfo: { enabled: false },
      revocation: { enabled: true },
      clientIdMetadataDocument: {
        enabled: true, ack: "draft-03",
        allowFetch: (_ctx: unknown, clientId: string) => isAllowedClient(clientId),
        allowClient: (_ctx: unknown, client: { redirectUris?: string[] }) => !!client.redirectUris?.length && client.redirectUris.every(isAllowedRedirect),
      },
      resourceIndicators: {
        enabled: true,
        defaultResource: () => resourceUrl(),
        useGrantedResource: () => true,
        getResourceServerInfo: (_ctx, resource) => {
          if (resource !== resourceUrl()) throw new errors.InvalidTarget();
          return { scope: mcpConfig.scope, audience: resourceUrl(), accessTokenFormat: "jwt", accessTokenTTL: L.accessTokenSeconds, jwt: { sign: { alg: "ES256" } } };
        },
      },
    } as Configuration["features"],
    // the token names its connection (hashed), so it dies the moment the connection is revoked
    extraTokenClaims: (_ctx, token) => ("grantId" in token && token.grantId ? { cid: hash(token.grantId as string) } : undefined),
    findAccount: async (_ctx, sub, token) => {
      const grantId = (token as { grantId?: string } | undefined)?.grantId;
      if (grantId ? !(await stillValid(sub, hash(grantId))) : !(await loadUser(sub))) return undefined;
      return { accountId: sub, claims: async () => ({ sub }) };
    },
    issueRefreshToken: async (_ctx, client) => client.grantTypeAllowed("refresh_token"),
    rotateRefreshToken: true,
    expiresWithSession: () => false,
    ttl: { AuthorizationCode: 60, AccessToken: L.accessTokenSeconds, RefreshToken: () => L.refreshTokenSeconds, Grant: L.connectionSeconds, Interaction: 15 * 60, Session: 5 * 60, IdToken: 5 * 60 },
    interactions: { policy: alwaysAsk(), url: (_ctx, interaction) => `${mcpConfig.oauthPath}/connect/${interaction.uid}` },
    renderError: (ctx, out) => { ctx.type = "html"; ctx.body = errorPage(out.error_description ?? out.error); },
  };
  const provider = new Provider(issuerUrl(), configuration);
  provider.proxy = true; // the address comes from MCP_PUBLIC_URL (see http.ts), not from the visitor
  provider.on("server_error", (_ctx, e) => console.error("[mcp-oauth]", e.message));
  return provider;
}

const g = globalThis as unknown as { __mcpProvider?: { issuer: string; provider: Provider } };
export function provider(): Provider {
  const issuer = issuerUrl();
  if (g.__mcpProvider?.issuer !== issuer) g.__mcpProvider = { issuer, provider: build() };
  return g.__mcpProvider!.provider;
}
