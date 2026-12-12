import { requireSession } from "@/lib/auth/session";
import { businessDate } from "@/lib/domain/dates";
import { resolveBranchIds } from "@/lib/queries/branches";
import { firstOrderDate, loadDashboard, withoutMoney } from "@/lib/queries/dashboard";
import { Dashboard } from "./dashboard";

const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

export default async function AdminHome({ searchParams }: PageProps<"/admin">) {
  const session = await requireSession({ kind: "admin" });
  const sp = await searchParams;
  const { ids, branches, selected } = await resolveBranchIds(session, typeof sp.branch === "string" ? sp.branch : null);
  const today = businessDate();
  const firstDay = (await firstOrderDate(ids)) ?? today;
  // ?from=&to= (range), ?date= (one day, older links) or ?date=all (since the first order)
  let from = day(sp.from) ?? day(sp.date) ?? (sp.date === "all" ? firstDay : today);
  let to = day(sp.to) ?? day(sp.date) ?? today;
  if (from > to) [from, to] = [to, from];
  const canSee = session.can("dashboard.view");
  const money = session.can("money.view"); // sales totals are only for the money login
  const full = canSee ? await loadDashboard(ids, from, to) : null;
  const data = full && !money ? withoutMoney(full) : full;
  return <Dashboard name={session.name} data={data} money={money} from={from} to={to} today={today} firstDay={firstDay} branch={selected} branches={branches.map((b) => ({ id: b.id, name: b.name }))} />;
}
