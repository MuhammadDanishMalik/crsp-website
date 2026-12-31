import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const desktop = !!process.env.DESKTOP_BUILD; // the installable Windows app carries its own server

const nextConfig: NextConfig = {
  ...(desktop ? { output: "standalone" as const, images: { unoptimized: true }, outputFileTracingExcludes: { "/**": [".data/**", ".env*", "desktop/**", "android/**"] } } : {}),
  // the migration files are read from disk at start-up: make sure serverless bundles carry them
  outputFileTracingIncludes: { "/**": ["./drizzle/**/*"] },
  serverExternalPackages: ["@electric-sql/pglite", "pdfkit", "exceljs", "oidc-provider"],
  // where Claude looks for the sign-in server of the MCP connector (docs/MCP.md); the answer comes from src/app/api/oauth
  rewrites: async () => ["oauth-authorization-server", "openid-configuration"].map((doc) => ({ source: `/.well-known/${doc}/api/oauth`, destination: `/api/oauth/.well-known/${doc}` })),
  // Going back to a page seen in the last 20 s shows it at once (and refreshes it quietly): tab switching no longer waits for the server every time.
  experimental: { staleTimes: { dynamic: 20, static: 180 } },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default withNextIntl(nextConfig);
