import bcrypt from "bcryptjs";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { ApiError, body, handle, rateLimit } from "@/lib/app-api/http";
import { WAIT_FOR_CODE, findByEmail, rows, sendCode } from "@/lib/app-api/accounts";

const schema = z.object({
  name: z.string().trim().min(2, "Enter your name").max(80),
  email: z.string().trim().toLowerCase().pipe(z.email("Enter a valid email").max(120)),
  phone: z.string().transform((p) => p.replace(/[^\d+]/g, "")).pipe(z.string().min(10, "Enter your phone number").max(15)),
  birthday: z.iso.date("Choose your birthday").refine((d) => d > "1900-01-01" && d < new Date(Date.now() - 5 * 365 * 86_400_000).toISOString().slice(0, 10), "Please check your birthday"),
  password: z.string().min(8, "Password needs at least 8 characters").max(72),
});

export const POST = handle(async (req) => {
  rateLimit(req, "register", 8);
  const v = await body(req, schema);
  const existing = await findByEmail(v.email);
  if (existing?.verified) throw new ApiError("This email already has an account. Please sign in.", 409);
  const passwordHash = await bcrypt.hash(v.password, 10);
  // an unverified account is only a claim: whoever receives the email code owns it
  const saved = await rows(sql`insert into mobile.accounts (name, email, phone, birthday, password_hash)
    values (${v.name}, ${v.email}, ${v.phone}, ${v.birthday}::date, ${passwordHash})
    on conflict (email) do update set name = excluded.name, phone = excluded.phone, birthday = excluded.birthday, password_hash = excluded.password_hash
    where mobile.accounts.verified = false and (mobile.accounts.code_sent_at is null or mobile.accounts.code_sent_at < now() - interval '60 seconds') returning id`);
  if (!saved.length) throw new ApiError(WAIT_FOR_CODE, 429); // details never change under a code that is still on its way
  return { email: v.email, ...(await sendCode(v.email)) };
});
