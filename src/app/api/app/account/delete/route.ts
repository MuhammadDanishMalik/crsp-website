import { z } from "zod";
import { body, handle, rateLimit } from "@/lib/app-api/http";
import { deleteAccount, takeCode } from "@/lib/app-api/accounts";

const schema = z.object({ email: z.string().trim().toLowerCase().max(120), code: z.string().regex(/^\d{6}$/, "Enter the 6-digit code") });

export const POST = handle(async (req) => {
  rateLimit(req, "delete", 20);
  const v = await body(req, schema);
  await deleteAccount(await takeCode(v.email, v.code, "delete"));
  return {};
});
