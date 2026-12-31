import "server-only";
import { createHmac, createPrivateKey, createPublicKey, type KeyObject } from "node:crypto";
import { runtimeEnv } from "@/lib/env";

/** MCP_SIGNING_KEY: a P-256 private key (PKCS#8, base64, one line). Made by scripts/mcp-key.mjs. */
type Keys = { publicKey: KeyObject; jwk: Record<string, unknown>; cookieSecret: string };
let made: { from: string; keys: Keys } | undefined;

export function keys(): Keys {
  const from = runtimeEnv("MCP_SIGNING_KEY") ?? "";
  if (made?.from === from) return made.keys;
  const key = createPrivateKey({ key: Buffer.from(from, "base64"), format: "der", type: "pkcs8" });
  if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1") throw new Error("MCP_SIGNING_KEY must be a P-256 key");
  const keys = { publicKey: createPublicKey(key), jwk: { ...key.export({ format: "jwk" }), alg: "ES256", use: "sig" }, cookieSecret: createHmac("sha256", from).update("mcp-cookies").digest("base64url") };
  made = { from, keys };
  return keys;
}
