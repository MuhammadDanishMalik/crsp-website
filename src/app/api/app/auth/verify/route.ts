import bcrypt from "bcryptjs";
import { z } from "zod";
import { ApiError, body, handle, rateLimit } from "@/lib/app-api/http";
import { markVerified, takeCode } from "@/lib/app-api/accounts";
import { session } from "@/lib/app-api/profile";

const schema = z.object({ email: z.string().trim().toLowerCase().max(120), code: z.string().regex(/^\d{6}$/, "Enter the 6-digit code"), password: z.string().max(72) });

export const POST = handle(async (req) => {
  rateLimit(req, "verify", 20);
  const v = await body(req, schema);
  const a = await takeCode(v.email, v.code, "verify");
  // somebody else may have signed up again with this email and their own password: only the password of the person who has the code counts
  if (!(await bcrypt.compare(v.password, a.password_hash))) throw new ApiError("Please sign up again");
  return session(await markVerified(a.id));
});
