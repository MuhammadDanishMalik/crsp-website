import { aiConfig, aiProblem } from "@/lib/ai/provider";
import { missingSafe } from "@/lib/ai/missing";
import { starters } from "@/lib/ai/starters";
import { usedToday } from "@/lib/ai/usage";
import { worthALook } from "@/lib/ai/watch";
import { weather } from "@/lib/ai/weather";
import { requireSession } from "@/lib/auth/session";
import { AssistantChat } from "./assistant-chat";

export default async function AssistantPage() {
  const session = await requireSession({ kind: "admin" });
  const [used, cards, findings, missing, sky] = await Promise.all([usedToday(), starters(session), worthALook(session), missingSafe(session), weather()]);
  return <AssistantChat starters={cards} findings={findings} missing={missing} weather={sky && `${sky.now.temp}° ${sky.now.sky}`} branch={session.branchName} me={`${session.staffId}:${session.branchId}`} problem={aiProblem()} used={used} limit={aiConfig().dailyLimit} />;
}
