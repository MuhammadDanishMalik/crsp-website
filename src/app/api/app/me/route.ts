import { handle } from "@/lib/app-api/http";
import { currentAccount } from "@/lib/app-api/accounts";
import { pointsOf, publicUser } from "@/lib/app-api/profile";

export const dynamic = "force-dynamic";

export const GET = handle(async (req) => {
  const a = await currentAccount(req);
  return { user: publicUser(a), points: await pointsOf(a.id) };
});
