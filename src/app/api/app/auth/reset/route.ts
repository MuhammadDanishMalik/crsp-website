import bcrypt from "bcryptjs";
import { z } from "zod";
import { body, handle, rateLimit } from "@/lib/app-api/http";
import { setPassword, takeCode } from "@/lib/app-api/accounts";
import { session } from "@/lib/app-api/profile";

const schema = z.object({
  email: z.string().trim().toLowerCase().max(120), code: z.string().regex(/^\d{6}$/, "Enter the 6-digit code"),
  password: z.string().min(8, "Password needs at least 8 characters").max(72),
});

export const POST = handle(async (req) => {
  rateLimit(req, "reset", 20);
  const v = await body(req, schema);
  const a = await takeCode(v.email, v.code, "reset");
  return session(await setPassword(a.id, await bcrypt.hash(v.password, 10)));
});
