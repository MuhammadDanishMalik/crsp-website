import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askServer } from "@/app/(admin)/admin/assistant/ask-server";
import type { StreamEvent } from "./steps";
import { eventStream } from "./stream";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
const done: StreamEvent = { t: "done", reply: "ok", cards: [], pdf: false, next: [], used: 1, limit: 150 };
const good = () => new Response(eventStream(async (tell) => tell(done)));
const cut = () => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(`\n{"t":"writing"}\n`)); setTimeout(() => c.error(new Error("network")), 10); } }));

describe("the line between the page and the AI", () => {
  it("speaks at once and keeps speaking while the AI thinks", async () => {
    const r = eventStream((tell) => new Promise((ok) => setTimeout(() => { tell(done); ok(); }, 30_000))).getReader(), dec = new TextDecoder();
    expect(dec.decode((await r.read()).value)).toBe("\n"); // before the AI has said anything
    await vi.advanceTimersByTimeAsync(29_000);
    let beats = 0;
    for (; beats < 5; beats++) expect(dec.decode((await r.read()).value)).toBe("\n");
    await vi.advanceTimersByTimeAsync(2_000);
    let rest = ""; for (;;) { const x = await r.read(); if (x.done) break; rest += dec.decode(x.value); }
    expect(JSON.parse(rest.trim())).toEqual(done);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("stops the AI when the person leaves", async () => {
    let signal!: AbortSignal;
    const r = eventStream((_, s) => { signal = s; return new Promise(() => {}); }).getReader();
    await r.read(); await r.cancel();
    expect(signal.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
  const ask = async (...answers: (() => Response)[]) => {
    const f = vi.fn(async () => (answers.length > 1 ? answers.shift()! : answers[0])()), seen: StreamEvent[] = [], restart = vi.fn(() => { seen.length = 0; });
    vi.stubGlobal("fetch", f);
    const p = askServer({}, (e) => seen.push(e), restart);
    await vi.advanceTimersByTimeAsync(20_000); await p;
    return { calls: f.mock.calls.length, seen, restarts: restart.mock.calls.length };
  };
  it("asks again by itself after a cut", async () => { expect(await ask(cut, good)).toEqual({ calls: 2, seen: [done], restarts: 1 }); });
  it("waits while the server restarts or still holds the old question", async () => {
    const busy = () => new Response(eventStream(async (tell) => tell({ t: "error", error: "The last question is still being answered." })));
    expect(await ask(() => new Response("", { status: 502 }), busy, good)).toEqual({ calls: 3, seen: [done], restarts: 2 });
  });
  it("gives up after three tries, and never repeats a real error", async () => {
    const lost = await ask(cut);
    expect(lost.calls).toBe(3); expect(lost.seen.at(-1)?.t).toBe("error");
    expect((await ask(() => Response.json({ error: "Sign in again" }, { status: 401 }))).calls).toBe(1);
  });
});
