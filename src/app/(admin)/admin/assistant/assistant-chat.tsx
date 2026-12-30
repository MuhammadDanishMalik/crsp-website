"use client";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, Bot, Check, FileDown, Paperclip, Send, Trash2, TriangleAlert, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { askServer } from "./ask-server";
import type { Touched } from "@/lib/ai/touched";
import type { Part } from "@/lib/ai/missing";
import { markPage } from "../ai-marks";
import { MicButton } from "./mic";
import { Replay } from "./replay";
import { enter, loadMotion } from "./motion";
import { Frame } from "./frame";
import { downloadPdf } from "./pdf";
import { Run, type Timed } from "./steps-view";
import type { Starter } from "@/lib/ai/starters";
import type { Finding } from "@/lib/ai/watch";
import { Welcome } from "./welcome";

type Card = { id: string; title: string; lines: string[]; warnings: string[]; image?: string; state?: "saving" | "approved" | "rejected" | "failed"; result?: string; touched?: Touched; play?: boolean };
type Item = { role: "user" | "assistant"; text: string; files?: string[]; cards?: Card[]; steps?: Timed[]; ms?: number; error?: boolean; fresh?: boolean; pdf?: boolean; next?: string[] };
type Attachment = { name: string; image?: string; text?: string };

const MAX_SIDE = 1400, MAX_CSV = 30_000, MAX_PHOTOS = 3;

/** Phone photos are several MB: shrink on this device, so sending is quick and reading stays cheap. */
async function shrink(file: File): Promise<string> {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  const x = c.getContext("2d")!;
  x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return c.toDataURL("image/jpeg", 0.8);
}

/** The cards that belong to the answer. The AI often looks twice, the second time better: only the last card of a kind stays, and at most two. */
const visualsOf = (m: Item) => {
  const last = [...new Map((m.steps ?? []).flatMap((s) => (s.visual ? [[s.visual.title, s.visual] as const] : []))).values()];
  const board = last.findLast((v) => v.board); // months side by side say it all: no second card about the same thing
  if (board) return [board];
  return last.length > 2 ? [last[0], last[last.length - 1]] : last;
};

/** The answer as plain text on the page; every word on its own, so it can come in one by one. */
const Answer = ({ text, fresh }: { text: string; fresh?: boolean }) => text.split("\n").filter((l) => l.trim()).map((l, k, lines) => {
  const point = /^\s*[-•]\s+/.test(l), words = l.replace(/^\s*[-•]\s+/, "").split(" ");
  const no = point ? lines.slice(0, k + 1).filter((x) => /^\s*[-•]\s+/.test(x)).length : 0;
  return <div key={k} data-line dir="auto" className={cn(point && "relative ps-9")}>{point && <span aria-hidden className="absolute start-0 top-0.5 grid size-6 place-items-center rounded-lg bg-surface-2 text-xs font-medium tabular-nums text-muted">{no}</span>}{!fresh ? words.join(" ") : words.map((w, i) => <span key={i}><span data-word className="inline-block max-w-full">{w}</span>{i < words.length - 1 ? " " : ""}</span>)}</div>;
});

/** What the AI is told about earlier messages, with the decisions on its cards. */
const asTurn = (m: Item) => ({
  role: m.role,
  text: [m.text, ...(m.files?.length ? [`[Attached earlier: ${m.files.join(", ")}]`] : []), ...(m.cards ?? []).map((c) => `[Card "${c.title}": ${c.lines.join("; ")}. ${c.state === "approved" ? `APPROVED and saved. ${c.result ?? ""}` : c.state === "rejected" ? "REJECTED by the person, nothing changed." : c.state === "failed" ? `Not saved: ${c.result}` : "Not decided yet."}]`)].filter(Boolean).join("\n").slice(0, 8000) || "…",
});

async function decideOnServer(id: string, approve: boolean): Promise<{ ok: boolean; error?: string; message?: string; touched?: Touched }> {
  try {
    const r = await fetch("/api/assistant/decide", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, approve }) });
    return await r.json();
  } catch { return { ok: false, error: "No connection. Try again." }; }
}

export function AssistantChat({ starters, findings, missing, weather, branch, me, problem, used: usedAtStart, limit }: { starters: Starter[]; findings: Finding[]; missing: { percent: number; parts: Part[] } | null; weather: string | null; branch: string; me: string; problem: string | null; used: number; limit: number }) {
  const store = `crsp-ai:${me}`;
  const [items, setItems] = useState<Item[]>([]);
  const [ready, setReady] = useState(false);
  const [text, setText] = useState("");
  const [files, setFiles] = useState<Attachment[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [steps, setSteps] = useState<Timed[]>([]);
  const [writing, setWriting] = useState(false);
  const [began, setBegan] = useState(0);
  const [used, setUsed] = useState(usedAtStart);
  const picker = useRef<HTMLInputElement>(null), end = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  // The talk stays while this window is open, so moving between admin pages does not lose it.
  useEffect(() => {
    let old: Item[] = [];
    try { old = JSON.parse(sessionStorage.getItem(store) ?? "[]") as Item[]; } catch { /* start empty */ }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sessionStorage exists only in the browser
    setItems(old.map((m) => ({ ...m, fresh: false, cards: m.cards?.map((c) => ({ ...c, play: false })) }))); setReady(true);
    loadMotion();
  }, [store]);
  useEffect(() => { if (ready) try { sessionStorage.setItem(store, JSON.stringify(items.slice(-40))); } catch { /* full: keep going */ } }, [items, ready, store]);
  const count = items.length;
  useEffect(() => { // while it works, follow the work; when the answer is in, start reading at its card
    if (!count) return;
    const asked = busy ? undefined : [...(end.current?.parentElement?.querySelectorAll('[data-from="assistant"]') ?? [])].at(-1);
    if (asked) asked.scrollIntoView({ block: "start" }); else end.current?.scrollIntoView({ block: "end" });
  }, [count, busy, steps]); // not on every change of a card: that would pull the page away from what was just approved

  async function attach(list: FileList | null) {
    setNote("");
    const next = [...files];
    for (const f of Array.from(list ?? [])) {
      try {
        if (f.type.startsWith("image/")) {
          if (next.filter((x) => x.image).length >= MAX_PHOTOS) { setNote(`At most ${MAX_PHOTOS} photos at a time`); continue; }
          next.push({ name: f.name, image: await shrink(f) });
        } else if (/\.(csv|txt)$/i.test(f.name) || f.type === "text/csv") {
          const t = await f.text();
          if (t.length > MAX_CSV) { setNote(`${f.name} is too long. Split it into smaller files.`); continue; }
          if (next.some((x) => x.text !== undefined)) { setNote("One CSV file at a time"); continue; }
          next.push({ name: f.name, text: t });
        } else setNote("Only photos and CSV files");
      } catch { setNote(`${f.name} could not be opened`); }
    }
    setFiles(next);
    if (picker.current) picker.current.value = "";
  }

  async function send(q = text) {
    if (busy || (!q.trim() && !files.length)) return;
    const mine: Item = { role: "user", text: q.trim(), files: files.map((f) => f.name) };
    const history = items.filter((m) => !m.error).slice(-14).map(asTurn);
    while (history[0]?.role === "assistant") history.shift();
    const csv = files.find((f) => f.text !== undefined);
    const payload = { turns: [...history, { role: "user", text: mine.text || "Read this and enter it." }], images: files.flatMap((f) => (f.image ? [f.image] : [])), file: csv ? { name: csv.name.slice(0, 120), text: csv.text } : null };
    setItems((x) => [...x, mine]); setText(""); setFiles([]); setNote(""); setBusy(true);
    setSteps([]); setWriting(false);
    let seen: Timed[] = [];
    const start = Date.now(), first = new Map<string, number>(); setBegan(start);
    await askServer(payload, (e) => {
      if (e.t === "step") { if (!first.has(e.step.id)) first.set(e.step.id, Date.now()); if (e.step.state !== "run") e.step = { ...e.step, ms: Date.now() - first.get(e.step.id)! } as Timed; seen = seen.some((x) => x.id === e.step.id) ? seen.map((x) => (x.id === e.step.id ? e.step : x)) : [...seen, e.step]; setSteps(seen); setWriting(false); }
      else if (e.t === "writing") setWriting(true);
      else if (e.t === "done") { setItems((x) => [...x, { role: "assistant", text: e.reply, cards: e.cards, steps: seen, ms: Date.now() - start, pdf: e.pdf, next: e.next, fresh: true }]); setUsed(e.used); }
      else setItems((x) => [...x, { role: "assistant", text: e.error, steps: seen.filter((s) => s.state !== "run"), ms: Date.now() - start, error: true, fresh: true }]);
    }, () => { seen = []; first.clear(); setSteps([]); setWriting(false); });
    setBusy(false); setSteps([]);
  }

  /** The PDF of one answer. "Make a PDF of that" has no figures of its own: then it is the answer before it. */
  async function savePdf(i: number) {
    let k = i;
    if (items[i].pdf && !visualsOf(items[i]).length) for (let j = i - 1; j >= 0; j--) if (items[j].role === "assistant" && !items[j].error) { k = j; break; }
    const m = items[k];
    try {
      await downloadPdf({ branch, question: items.slice(0, k).findLast((x) => x.role === "user")?.text ?? "", answer: m.text, visuals: visualsOf(m), cards: (m.cards ?? []).map((c) => ({ title: c.title, lines: [...c.lines, ...c.warnings], state: c.state === "approved" ? "Approved and saved" : c.state === "rejected" ? "Rejected, nothing changed" : c.state === "failed" ? "Not saved" : "Not approved yet" })) });
    } catch { setNote("The PDF could not be made. Try again."); }
  }

  async function decide(id: string, approve: boolean) {
    const patch = (p: Partial<Card>) => setItems((x) => x.map((m) => (m.cards?.some((c) => c.id === id) ? { ...m, cards: m.cards.map((c) => (c.id === id ? { ...c, ...p } : c)) } : m)));
    patch({ state: "saving" });
    const r = await decideOnServer(id, approve);
    patch(r.ok ? { state: approve ? "approved" : "rejected", result: r.message, touched: r.touched, play: true } : { state: "failed", result: r.error });
    if (r.ok && r.touched?.page.startsWith("/admin")) markPage(r.touched);
  }

  return (
    <div className="mx-auto flex h-full max-w-3xl flex-col">
      <div className="mb-3 flex items-center gap-3">
        <Bot size={20} className="text-brand" />
        <h1 className="flex-1 text-lg font-bold">AI Assistant</h1>
        <span className="text-sm tabular-nums text-muted">{used} of {limit} today</span>
        {items.length > 0 && <button onClick={() => setItems([])} disabled={busy} className="grid size-11 place-items-center rounded-xl text-muted hover:bg-surface-2" title="Clear this talk" aria-label="Clear this talk"><Trash2 size={18} /></button>}
      </div>
      {problem && <p role="alert" className="mb-3 rounded-xl border border-warn bg-surface p-3 text-sm">{problem}</p>}

      <div className="flex-1 space-y-4 overflow-y-auto overflow-x-hidden pb-4 scroll-thin" aria-live="polite">
        {ready && !items.length && (
          <Welcome starters={starters} findings={findings} missing={missing} weather={weather} onAsk={(q) => void send(q)} disabled={busy || !!problem} />
        )}
        {items.map((m, i) => (m.role === "user" && (items[i + 1]?.role === "assistant" || (busy && i === items.length - 1)) ? null : // shown inside the card of its answer
          <div key={i} data-from={m.role} ref={m.fresh ? enter : undefined} className={cn("flex flex-col gap-2", m.role === "user" ? "items-end" : "items-start")}>
            {m.role === "user" ? <div dir="auto" className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl bg-brand px-4 py-3 leading-relaxed text-brand-fg">{m.text}{!!m.files?.length && <span className="mt-1 block text-sm opacity-80">{m.files.join(", ")}</span>}</div>
              : <Run question={items[i - 1]?.text || "Read this and enter it."} files={items[i - 1]?.files} steps={m.steps ?? []} visuals={visualsOf(m)} ms={m.ms} bad={m.error} answer={m.text ? <Answer text={m.text} fresh={m.fresh} /> : undefined}
                action={!m.error && <Button data-card={m.pdf || undefined} variant={m.pdf ? "primary" : "secondary"} className="rounded-full" onClick={() => void savePdf(i)}><FileDown size={16} /> {m.pdf ? "Download PDF" : "PDF"}</Button>} />}
            {m.cards?.map((c) => (
              <Frame key={c.id} data-card aria-label={c.title} className={cn(!c.state && "ring-2 ring-accent")}
                footer={!c.state || c.state === "saving" ? (
                  <><span className="flex-1 text-muted">Nothing is changed yet</span>
                    <Button variant="secondary" disabled={c.state === "saving"} onClick={() => decide(c.id, false)}><X size={18} /> Reject</Button>
                    <Button variant="success" disabled={c.state === "saving"} onClick={() => decide(c.id, true)}><Check size={18} /> Approve</Button></>
                ) : <span className={cn("font-semibold", c.state === "approved" ? "text-success" : c.state === "failed" ? "text-danger" : "text-muted")}>{c.state === "approved" ? `Approved. ${c.result ?? ""}` : c.state === "rejected" ? "Rejected. Nothing was changed." : c.result}</span>}>
                <h2 className="font-bold">{c.title}</h2>
                {/* eslint-disable-next-line @next/next/no-img-element -- a private photo of this shop */}
                {c.image && <img src={c.image} alt="The new photo" className="ai-appear mt-3 aspect-video w-full rounded-2xl bg-background object-contain" />}
                <ul className="mt-3 space-y-2 border-t border-border pt-3 text-sm">{c.lines.map((l, k) => <li key={k} dir="auto" className="tabular-nums">{l}</li>)}</ul>
                {c.warnings.map((w, k) => <p key={k} className="mt-2 flex gap-2 text-sm text-warn"><TriangleAlert size={16} className="mt-0.5 shrink-0" />{w}</p>)}
                {c.state === "approved" && c.touched && <Replay t={c.touched} lines={c.lines} play={!!c.play} />}
              </Frame>
            ))}
            {!busy && i === items.length - 1 && !!m.next?.length && <div className="w-full border-t border-border pt-3"><p className="mb-1 px-1 text-sm text-muted">You can also ask</p>{m.next.map((q) => <button key={q} data-next type="button" dir="auto" onClick={() => void send(q)} disabled={!!problem} className="flex min-h-11 w-full items-center gap-3 rounded-xl px-1 text-start text-sm font-medium hover:bg-surface-2"><span className="flex-1">{q}</span><ArrowRight size={16} className="shrink-0 text-muted" /></button>)}</div>}
          </div>
        ))}
        {busy && <Run question={items.at(-1)?.text || "Read this and enter it."} files={items.at(-1)?.files} steps={steps} visuals={visualsOf({ role: "assistant", text: "", steps })} live writing={writing} began={began} />}
        <div ref={end} />
      </div>

      {note && <p role="alert" className="mb-2 text-sm text-danger">{note}</p>}
      {files.length > 0 && <div className="mb-2 flex flex-wrap gap-2">{files.map((f, i) => <button key={i} onClick={() => setFiles(files.filter((_, k) => k !== i))} className="flex min-h-9 items-center gap-2 rounded-lg bg-surface-2 px-3 text-sm" aria-label={`Remove ${f.name}`}>{f.name} <X size={14} /></button>)}</div>}
      <form onSubmit={(e) => { e.preventDefault(); void send(); }} className="rounded-3xl border border-border bg-surface p-2 shadow-sm focus-within:border-muted">
        <input ref={picker} type="file" accept="image/*,.csv,text/csv" multiple hidden onChange={(e) => void attach(e.target.files)} />
        <textarea ref={box} dir="auto" rows={1} value={text} maxLength={4000} onChange={(e) => setText(e.target.value)} placeholder="Ask, or tell it what to change" aria-label="Your question"
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }}
          className="block max-h-40 min-h-11 w-full resize-none bg-transparent px-3 py-2.5 [field-sizing:content] placeholder:text-muted focus:outline-none" />
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => picker.current?.click()} disabled={busy} title="Photo of a bill, or CSV" aria-label="Attach a photo or CSV" className="grid size-11 place-items-center rounded-full bg-surface-2 hover:bg-border"><Paperclip size={18} /></button>
          <MicButton disabled={busy || !!problem} onProblem={setNote} onText={(t) => { setText((x) => (x.trim() ? `${x.trimEnd()} ${t}` : t).slice(0, 4000)); box.current?.focus(); }} />
          <span className="flex-1" />
          <button type="submit" disabled={busy || !!problem || (!text.trim() && !files.length)} aria-label="Send" className="grid size-11 place-items-center rounded-full bg-brand text-brand-fg"><Send size={18} /></button>
        </div>
      </form>
    </div>
  );
}
