// Makes the value for MCP_SIGNING_KEY:  node scripts/mcp-key.mjs
import { generateKeyPairSync } from "node:crypto";
console.log(generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "der" }).toString("base64"));
