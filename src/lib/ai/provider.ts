import "server-only";
import { runtimeEnv } from "@/lib/env";

/** One small client for any OpenAI-compatible chat service (DeepInfra by default). No SDK: nothing extra to load on the shop PC. */
export type Part = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };
export type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };
export type Msg =
  | { role: "system" | "user"; content: string | Part[] }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[]; reasoning_content?: string }
  | { role: "tool"; tool_call_id: string; content: string };
export type ToolSpec = { type: "function"; function: { name: string; description: string; parameters: object } };

export class AiError extends Error {}

const clean = (v: string | undefined) => (v ?? "").trim().replace(/^["']|["']$/g, "");
export function aiConfig() {
  const base = (clean(runtimeEnv("AI_BASE_URL")) || "https://api.deepinfra.com/v1/openai").replace(/\/+$/, "");
  const model = clean(runtimeEnv("AI_MODEL")) || "deepseek-ai/DeepSeek-V4.1-Flash-1214";
  const limit = Math.floor(Number(clean(runtimeEnv("AI_DAILY_LIMIT"))));
  return {
    key: clean(runtimeEnv("AI_API_KEY")),
    effort: clean(runtimeEnv("AI_REASONING_EFFORT")) || "high",
    base, model, visionModel: clean(runtimeEnv("AI_VISION_MODEL")) || model, dailyLimit: limit > 0 ? limit : 150,
  };
}

// A refused key or an empty balance does not fix itself: stop calling for a while instead of repeating a call that must fail.
const g = globalThis as unknown as { __crspAiBlock?: { key: string; until: number; why: string } };
const BLOCK_MS = 10 * 60_000;

/** Why the assistant cannot be used right now, or null. Costs nothing: no call is made. */
export function aiProblem(): string | null {
  const c = aiConfig();
  if (!c.key) return "The AI key is not set yet. Add AI_API_KEY to the server's env file and restart.";
  if (c.key.length < 20 || /\s/.test(c.key)) return "The AI key looks incomplete. Copy it again in full.";
  if (!/^https:\/\//.test(c.base) && !/^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(c.base)) return "AI_BASE_URL must start with https://";
  const b = g.__crspAiBlock;
  return b && b.key === c.key && b.until > Date.now() ? b.why : null;
}

export async function chat(messages: Msg[], tools: ToolSpec[], opts: { vision?: boolean; signal?: AbortSignal } = {}): Promise<{ content: string; toolCalls: ToolCall[]; reasoning?: string }> {
  const problem = aiProblem();
  if (problem) throw new AiError(problem);
  const c = aiConfig();
  const block = (why: string) => { g.__crspAiBlock = { key: c.key, until: Date.now() + BLOCK_MS, why }; return new AiError(why); };
  const ask = (effort: string) => JSON.stringify({
    model: opts.vision ? c.visionModel : c.model, messages, ...(tools.length ? { tools, tool_choice: "auto" } : {}), max_tokens: 7000, stream: false,
    ...(effort === "off" ? {} : { reasoning_effort: effort }), // a little thinking helps it doubt odd records; the sums are done by our own code
  });
  let body = ask(c.effort), shorter = false;
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(`${c.base}/chat/completions`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${c.key}` }, body, cache: "no-store", signal: AbortSignal.any([AbortSignal.timeout(90_000), ...(opts.signal ? [opts.signal] : [])]) });
    } catch (e) {
      if (opts.signal?.aborted) throw new AiError("The question was stopped.");
      throw new AiError(e instanceof Error && e.name === "TimeoutError" ? "The AI took too long. Try again." : "No internet connection to the AI service.");
    }
    if (res.ok) {
      const j = (await res.json().catch(() => null)) as { choices?: { finish_reason?: string; message?: { content?: string | null; tool_calls?: ToolCall[]; reasoning_content?: string | null } }[] } | null;
      const ch = j?.choices?.[0];
      if (!ch?.message) throw new AiError("The AI sent an empty answer. Try again.");
      // a tool call cut off by the length limit has broken arguments: never act on it
      if (ch.finish_reason === "length" && ch.message.tool_calls?.length) {
        if (!shorter && c.effort !== "off") { shorter = true; body = ask("low"); continue; } // it thought until no room was left: once more, thinking less
        throw new AiError("That was too long for one answer. Send it in smaller parts.");
      }
      return { content: ch.message.content ?? "", toolCalls: ch.message.tool_calls ?? [], reasoning: ch.message.reasoning_content ?? undefined };
    }
    const detail = (await res.text().catch(() => "")).slice(0, 300).replaceAll(c.key, "[key]");
    console.error(`[ai] ${res.status} ${detail}`);
    if (res.status === 401 || res.status === 403) throw block("The AI company refused the key. Check that it is complete and belongs to the company in AI_BASE_URL.");
    if (res.status === 402) throw block("The AI account has no balance left. Top it up.");
    if ((res.status === 429 || res.status >= 500) && attempt === 0) { await new Promise((r) => setTimeout(r, 1500)); continue; } // one retry only
    if (res.status === 429) throw new AiError("The AI service is busy. Wait a minute and try again.");
    if (opts.vision && (res.status === 400 || res.status === 422)) throw new AiError("The AI could not read this photo. Try a clearer one, or type the bill.");
    throw new AiError(`The AI service answered with an error (${res.status}).`);
  }
}
