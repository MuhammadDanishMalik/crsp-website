"use client";
import { useEffect, useRef, useState } from "react";
import { LoaderCircle, Mic, Square, X } from "lucide-react";

const LONGEST = 120; // seconds
const round = "grid size-11 place-items-center rounded-full";

/** Speak instead of typing: the words come back as text in the question box, to be read before sending. */
export function MicButton({ disabled, onText, onProblem }: { disabled: boolean; onText: (t: string) => void; onProblem: (p: string) => void }) {
  const [state, setState] = useState<"idle" | "on" | "reading">("idle");
  const [secs, setSecs] = useState(0);
  const rec = useRef<MediaRecorder | null>(null), keep = useRef(true), alive = useRef(true);

  useEffect(() => { alive.current = true; return () => { alive.current = false; keep.current = false; if (rec.current?.state === "recording") rec.current.stop(); }; }, []);
  useEffect(() => {
    if (state !== "on") return;
    const began = Date.now();
    const t = setInterval(() => { const x = Math.floor((Date.now() - began) / 1000); setSecs(x); if (x >= LONGEST) rec.current?.stop(); }, 250);
    return () => clearInterval(t);
  }, [state]);

  async function start() {
    onProblem("");
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") return onProblem("This browser cannot record. Open the page in Chrome or Safari over https.");
    let mic: MediaStream;
    try { mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
    catch (e) { return onProblem(e instanceof DOMException && e.name === "NotFoundError" ? "No microphone was found." : "The microphone is blocked. Allow it in the browser, next to the address, and try again."); }
    if (!alive.current) return mic.getTracks().forEach((t) => t.stop());
    const type = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"].find((t) => MediaRecorder.isTypeSupported(t));
    const r = new MediaRecorder(mic, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 32_000 }), parts: Blob[] = [], began = Date.now();
    r.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
    r.onstop = async () => {
      mic.getTracks().forEach((t) => t.stop());
      if (!keep.current || Date.now() - began < 600) { if (alive.current) { setState("idle"); if (keep.current) onProblem("That was too short. Tap the microphone, speak, then tap the square."); } return; }
      setState("reading");
      try {
        const res = await fetch("/api/assistant/voice", { method: "POST", headers: { "content-type": (r.mimeType || "audio/webm").split(";")[0] }, body: new Blob(parts) });
        const j = (await res.json().catch(() => null)) as { text?: string; error?: string } | null;
        if (!alive.current) return;
        if (res.ok && j?.text) onText(j.text); else onProblem(j?.error ?? "The recording could not be turned into text. Try again.");
      } catch { if (alive.current) onProblem("No connection. Try again, or type it."); }
      if (alive.current) setState("idle");
    };
    rec.current = r; keep.current = true; setSecs(0); r.start(); setState("on");
  }
  const stop = (use: boolean) => { keep.current = use; rec.current?.stop(); };

  if (state === "reading") return <span role="status" className="flex min-h-11 items-center gap-2 px-2 text-sm text-muted"><LoaderCircle size={18} className="animate-spin" /> Writing what you said</span>;
  if (state === "on") return (
    <span className="flex items-center gap-2">
      <button type="button" onClick={() => stop(true)} aria-label="Stop and write it down" className={`${round} bg-brand text-brand-fg`}><Square size={16} fill="currentColor" /></button>
      <span role="timer" className="flex items-center gap-2 text-sm tabular-nums"><span aria-hidden className="size-2 animate-pulse rounded-full bg-brand" />Listening {Math.floor(secs / 60)}:{String(secs % 60).padStart(2, "0")}</span>
      <button type="button" onClick={() => stop(false)} aria-label="Throw this recording away" className={`${round} text-muted hover:bg-surface-2`}><X size={18} /></button>
    </span>
  );
  return <button type="button" onClick={() => void start()} disabled={disabled} title="Speak" aria-label="Speak your question" className={`${round} bg-surface-2 hover:bg-border`}><Mic size={18} /></button>;
}
