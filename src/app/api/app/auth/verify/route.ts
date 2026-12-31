import { z } from "zod";
import { body, handle, rateLimit } from "@/lib/app-api/http";
import { checkCode } from "@/lib/app-api/accounts";
import { session } from "@/lib/app-api/profile";

const schema = z.object({ email: z.string().trim().toLowerCase().max(120), code: z.string().regex(/^\d{6}$/, "Enter the 6-digit code") });

export const POST = handle(async (req) => {
  rateLimit(req, "verify", 20);
  const v = await body(req, schema);
  return session(await checkCode(v.email, v.code));
});
