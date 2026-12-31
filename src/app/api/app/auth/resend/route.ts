import { z } from "zod";
import { body, handle, rateLimit } from "@/lib/app-api/http";
import { findByEmail, sendCode } from "@/lib/app-api/accounts";

export const POST = handle(async (req) => {
  rateLimit(req, "resend", 5);
  const { email } = await body(req, z.object({ email: z.string().trim().toLowerCase().max(120) }));
  const a = await findByEmail(email);
  return a && !a.verified ? sendCode(email) : {};
});
