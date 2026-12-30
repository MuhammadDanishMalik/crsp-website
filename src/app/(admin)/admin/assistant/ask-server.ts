import type { StreamEvent } from "@/lib/ai/steps";

const WAITS = [2_000, 6_000]; // a restart of the server takes a few seconds
const BUSY = "The last question is still being answered."; // same words as in usage.ts

/** Reads the answer line by line, so every step shows the moment it happens. True when it ended properly, false when the line was cut. */
async function once(data: unknown, on: (e: StreamEvent) => void, again: boolean): Promise<boolean> {
  let finished = false, busy = false;
  const line = (l: string) => {
    if (!l.trim()) return;
    const e = JSON.parse(l) as StreamEvent;
    if (again && e.t === "error" && e.error === BUSY) { busy = true; return; } // the server has not yet noticed that the first line was cut
    if (e.t === "done" || e.t === "error") finished = true;
    on(e);
  };
  try {
    const r = await fetch("/api/assistant", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) });
    if ([502, 503, 504].includes(r.status)) return false; // the server is restarting
    if (!r.ok || !r.body) { on({ t: "error", error: ((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? "Something went wrong" }); return true; }
    const reader = r.body.getReader(), dec = new TextDecoder();
    let rest = "";
    for (;;) {
      const { done, value } = await reader.read();
      rest += dec.decode(value, { stream: !done });
      const lines = rest.split("\n");
      rest = lines.pop() ?? "";
      lines.forEach(line);
      if (done) break;
    }
    line(rest);
  } catch { /* cut */ }
  return finished && !busy;
}

/** Asks, and asks again by itself when the connection is cut. Safe to repeat: an answer never changes anything, only Approve does. */
export async function askServer(data: unknown, on: (e: StreamEvent) => void, restart: () => void) {
  for (let i = 0; ; i++) {
    if (await once(data, on, i > 0)) return;
    if (i >= WAITS.length) return on({ t: "error", error: "The server could not be reached, also after trying again. Check the internet and ask once more." });
    restart();
    await new Promise((r) => setTimeout(r, WAITS[i]));
  }
}
