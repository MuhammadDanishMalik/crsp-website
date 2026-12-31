import { ApiError, accountIdOf, handle } from "@/lib/app-api/http";
import { findById } from "@/lib/app-api/accounts";
import { pointsOf, publicUser } from "@/lib/app-api/profile";

export const dynamic = "force-dynamic";

export const GET = handle(async (req) => {
  const id = await accountIdOf(req);
  const a = await findById(id);
  if (!a?.verified) throw new ApiError("Please sign in again", 401);
  return { user: publicUser(a), points: await pointsOf(id) };
});
