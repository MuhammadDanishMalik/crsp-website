import { z } from "zod";
import { ApiError, body, handle, rateLimit } from "@/lib/app-api/http";
import { findByEmail, sendCode } from "@/lib/app-api/accounts";

/** Step 1 of deleting an account, from the app or /delete-account. The same answer whether or not the email has an account. */
export const POST = handle(async (req) => {
  rateLimit(req, "delete-request", 5);
  const { email } = await body(req, z.object({ email: z.string().trim().toLowerCase().max(120) }));
  if (!(await findByEmail(email))) return {};
  return sendCode(email, "delete").catch((e) => { if (e instanceof ApiError && e.status === 429) return {}; throw e; });
});
