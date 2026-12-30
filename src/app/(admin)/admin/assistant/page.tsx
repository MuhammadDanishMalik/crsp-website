import { aiConfig, aiProblem } from "@/lib/ai/provider";
import { starters } from "@/lib/ai/starters";
import { usedToday } from "@/lib/ai/usage";
import { requireSession } from "@/lib/auth/session";
import { AssistantChat } from "./assistant-chat";

export default async function AssistantPage() {
  const session = await requireSession({ kind: "admin" });
  const [used, cards] = await Promise.all([usedToday(), starters(session)]);
  return <AssistantChat starters={cards} branch={session.branchName} me={`${session.staffId}:${session.branchId}`} problem={aiProblem()} used={used} limit={aiConfig().dailyLimit} />;
}
