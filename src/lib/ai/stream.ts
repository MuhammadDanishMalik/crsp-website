import type { StreamEvent } from "./steps";

const BEAT_MS = 5_000;

/**
 * One JSON object per line. An empty line goes out at once and then every few seconds: while the AI thinks nothing else is sent,
 * and a line that stays silent for long is cut by phones, routers and browsers. Readers skip empty lines.
 * When the person leaves, `signal` stops the paid AI call too.
 */
export function eventStream(run: (tell: (e: StreamEvent) => void, signal: AbortSignal) => Promise<void>): ReadableStream<Uint8Array> {
  const enc = new TextEncoder(), gone = new AbortController();
  let beat: ReturnType<typeof setInterval> | undefined;
  return new ReadableStream<Uint8Array>({
    async start(ctl) {
      const send = (line: string) => { try { ctl.enqueue(enc.encode(`${line}\n`)); } catch { /* the page was closed */ } };
      send("");
      beat = setInterval(() => send(""), BEAT_MS);
      try { await run((e) => send(JSON.stringify(e)), gone.signal); } finally { clearInterval(beat); }
      try { ctl.close(); } catch { /* already closed */ }
    },
    cancel() { clearInterval(beat); gone.abort(); },
  });
}
