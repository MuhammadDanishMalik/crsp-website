import { requireSession } from "@/lib/auth/session";
import { resolveBranchIds } from "@/lib/queries/branches";
import { loadManageableOrders } from "@/lib/queries/orders";
import { OrdersManager } from "@/components/orders/orders-manager";
import { DateRangeBar } from "@/components/admin/date-range-bar";
import { businessDate } from "@/lib/domain/dates";
import { firstOrderDate } from "@/lib/queries/dashboard";

const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const MAX_IN_RANGE = 1500; // more than this makes the page heavy on the shop PC (totals for long ranges: Dashboard)

const VOID_REASONS = [
  "Customer changed mind",
  "Wrong items entered",
  "Kitchen unable to prepare",
  "Accidental duplicate order",
  "Cashier test entry",
];

const REFUND_REASONS = [
  "Food quality issue",
  "Incorrect order received",
  "Long delay / cancelled",
  "Customer complaint",
  "Overcharged by cashier",
];

export default async function AdminOrdersPage({ searchParams }: PageProps<"/admin/orders">) {
  const session = await requireSession({ kind: "admin" });
  const sp = await searchParams;
  const { ids } = await resolveBranchIds(session, typeof sp.branch === "string" ? sp.branch : null);
  // No range: the newest 200. With ?from=&to=: every order of those days, back to the very first one.
  let from = day(sp.from), to = day(sp.to);
  if (from && !to) to = from;
  if (from && to && from > to) [from, to] = [to, from];
  const today = businessDate();
  const [orders, firstDay] = await Promise.all([loadManageableOrders(ids, from && to ? MAX_IN_RANGE : 200, from && to ? { from, to } : undefined), firstOrderDate(ids)]);
  const nice = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const period = from && to ? (from === to ? nice(from) : `${nice(from)} – ${nice(to)}`) : null;

  return (
    <div className="flex h-full flex-col">
      <div className="mb-4">
        <h1 className="text-2xl font-bold tracking-tight">Orders Record & History</h1>
        <p className="text-sm text-muted">
          Real-time order audit trail, Kitchen tickets (KOT), customer receipts, item voids, and refunds.
        </p>
      </div>

      <div className="mb-4 space-y-2">
        <DateRangeBar from={from} to={to} today={today} firstDay={firstDay ?? today} latest="Latest" />
        <p className="text-xs text-muted">
          {period ? `${orders.length} orders · ${period}` : "Showing the newest 200 orders. Choose dates above to see any day, back to the first order."}
          {orders.length >= MAX_IN_RANGE && " (only the newest 1,500: choose a shorter range to see older ones. Totals for any range: Dashboard)"}
        </p>
      </div>
      <OrdersManager
        key={period ?? "latest"}
        period={period}
        liveUntil={to}
        orders={orders}
        can={{
          void: session.can("order.void"),
          refund: session.can("refund.create") || session.can("refund.approve"),
          reprint: session.can("order.reprint"),
          money: session.can("money.view"),
        }}
        reasons={{
          void: VOID_REASONS,
          refund: REFUND_REASONS,
        }}
        context="admin"
      />
    </div>
  );
}
