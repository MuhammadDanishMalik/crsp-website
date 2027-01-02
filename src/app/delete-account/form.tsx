"use client";
import { useState, type FormEvent } from "react";

const FIELD = "mt-1 h-12 w-full rounded-xl border border-zinc-400 bg-white px-4 text-base text-zinc-900 outline-none focus:border-[#d62828] focus:ring-2 focus:ring-[#d62828]/30";
const BUTTON = "h-12 w-full rounded-full bg-[#d62828] px-6 font-bold text-white hover:bg-[#b81f1f] disabled:opacity-60";

export function DeleteForm() {
  const [step, setStep] = useState<"email" | "code" | "done">("email");
  const [email, setEmail] = useState(""), [code, setCode] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [testCode, setTestCode] = useState("");

  async function send(path: string, body: object): Promise<{ devCode?: string } | null> {
    setBusy(true); setError("");
    try {
      const r = await fetch(`/api/app/account/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const j = await r.json();
      if (r.ok) return j;
      setError(j.error ?? "Something went wrong. Please try again.");
    } catch { setError("No connection. Check your internet and try again."); } finally { setBusy(false); }
    return null;
  }
  async function askCode(e: FormEvent) {
    e.preventDefault();
    const j = await send("delete/request", { email });
    if (j) { setTestCode(j.devCode ?? ""); setCode(""); setStep("code"); }
  }
  async function remove(e: FormEvent) {
    e.preventDefault();
    if (await send("delete", { email, code })) setStep("done");
  }

  return (
    <div className="mt-8 rounded-2xl border border-[#efe4d2] bg-white p-5" aria-live="polite">
      {step === "email" && (
        <form onSubmit={askCode} className="space-y-4">
          <label className="block font-semibold">Email<input className={FIELD} type="email" autoComplete="email" required maxLength={120} value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          <button className={BUTTON} disabled={busy}>{busy ? "Sending…" : "Send me a code"}</button>
        </form>
      )}
      {step === "code" && (
        <form onSubmit={remove} className="space-y-4">
          <p>If {email} has a CRSP account, a 6-digit code is on its way. Look in spam too. If nothing arrives, wait a minute and ask again.</p>
          {testCode && <p className="font-semibold text-[#b81f1f]">Test mode (no email is sent): {testCode}</p>}
          <label className="block font-semibold">Code<input className={FIELD} inputMode="numeric" autoComplete="one-time-code" required pattern="\d{6}" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} /></label>
          <button className={BUTTON} disabled={busy || code.length !== 6}>{busy ? "Deleting…" : "Delete my account"}</button>
          <button type="button" className="h-11 w-full font-semibold text-zinc-700 underline underline-offset-4" onClick={() => { setError(""); setStep("email"); }}>Use another email or ask for a new code</button>
        </form>
      )}
      {step === "done" && <p className="font-semibold">Your account is deleted. If you still have the CRSP app, it will sign you out.</p>}
      {error && <p role="alert" className="mt-4 font-semibold text-[#b81f1f]">{error}</p>}
    </div>
  );
}
