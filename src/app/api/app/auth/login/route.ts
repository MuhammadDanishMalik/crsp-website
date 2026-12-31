import bcrypt from "bcryptjs";
import { z } from "zod";
import { ApiError, body, handle, rateLimit } from "@/lib/app-api/http";
import { findByEmail, sendCode } from "@/lib/app-api/accounts";
import { session } from "@/lib/app-api/profile";

export const POST = handle(async (req) => {
  rateLimit(req, "login", 10);
  const v = await body(req, z.object({ email: z.string().trim().toLowerCase().max(120), password: z.string().max(72) }));
  const a = await findByEmail(v.email);
  if (!a || !(await bcrypt.compare(v.password, a.password_hash))) throw new ApiError("Wrong email or password", 401);
  if (!a.verified) {
    const sent = await sendCode(a.email).catch((e) => { if (e instanceof ApiError && e.status === 429) return {}; throw e; });
    throw new ApiError("Please verify your email first", 403, { needsVerification: true, email: a.email, ...sent });
  }
  return session(a);
});
