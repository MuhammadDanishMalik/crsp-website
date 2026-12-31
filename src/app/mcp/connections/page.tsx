import type { Metadata } from "next";
import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";
import { mcpConfig, offReason } from "@/mcp/config";
import { endConnection, listConnections } from "@/mcp/oauth/store";

export const metadata: Metadata = { title: "Connected apps", robots: { index: false } };
export const dynamic = "force-dynamic";

/** Only the password sign-in of the admin panel, not a till PIN. */
async function me() {
  const session = await getSession();
  return session?.kind === "admin" ? session : null;
}

async function disconnect(form: FormData) {
  "use server";
  const session = await me();
  if (!session) redirect("/login");
  await endConnection(String(form.get("id") ?? ""), session.staffId);
  revalidatePath(mcpConfig.connectionsPath);
}

export default async function ConnectionsPage() {
  if (offReason()) notFound();
  const session = await me();
  if (!session) redirect("/login");
  const list = await listConnections(session.staffId);
  const when = (v: string | null) => (v ? new Date(v).toLocaleString("en-GB", { timeZone: "Asia/Karachi", dateStyle: "medium", timeStyle: "short" }) : "never");
  return (
    <main className="mx-auto min-h-screen max-w-2xl bg-background p-6 text-foreground">
      <h1 className="text-xl font-bold">Connected apps</h1>
      <p className="mt-1 text-sm text-muted">Apps that can read the business data as {session.name}. Disconnecting works at once.</p>
      <ul className="mt-6 space-y-3">
        {list.map((c) => (
          <li key={c.id} className="flex items-center justify-between gap-4 rounded-xl border border-border bg-surface p-4">
            <div className="min-w-0 text-sm">
              <p className="font-semibold">{c.client_name}</p>
              <p className="text-muted">Connected {when(c.created_at)}. Last used: {when(c.last_used_at)}.</p>
            </div>
            <form action={disconnect}>
              <input type="hidden" name="id" value={c.id} />
              <button className="h-11 rounded-xl border border-border px-4 text-sm font-semibold text-danger">Disconnect</button>
            </form>
          </li>
        ))}
      </ul>
      {!list.length && <p className="mt-6 rounded-xl border border-border bg-surface p-4 text-sm">No app is connected.</p>}
      <a href="/admin" className="mt-6 inline-block text-sm text-muted underline">Back to the admin panel</a>
    </main>
  );
}
