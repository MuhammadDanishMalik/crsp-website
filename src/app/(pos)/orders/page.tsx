import { requireSession } from "@/lib/auth/session";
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

export default async function PosOrdersPage({ searchParams }: PageProps<"/orders">) {
  const session = await requireSession({ kind: "pos" });
  // Newest 200 by default; any day back to the first order with ?from=&to= (reprint an old slip, find an old order).
  const sp = await searchParams;
  let from = day(sp.from), to = day(sp.to);
  if (from && !to) to = from;
  if (from && to && from > to) [from, to] = [to, from];
  const today = businessDate();
  const [orders, firstDay] = await Promise.all([loadManageableOrders(session.branchId, from && to ? MAX_IN_RANGE : 200, from && to ? { from, to } : undefined), firstOrderDate([session.branchId])]);
  const nice = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const period = from && to ? (from === to ? nice(from) : `${nice(from)} – ${nice(to)}`) : null;

  return (
    <div className="flex h-full flex-col bg-background text-foreground">
      <div className="space-y-1 px-4 pt-3">
        <DateRangeBar from={from} to={to} today={today} firstDay={firstDay ?? today} latest="Latest" />
        <p className="text-xs text-muted">{period ? `${orders.length} orders · ${period}${orders.length >= MAX_IN_RANGE ? " (newest 1,500 only: choose a shorter range)" : ""}` : "Newest 200 orders. Choose dates to see older ones."}</p>
      </div>
      <OrdersManager
        key={period ?? "latest"}
        period={period}
        liveUntil={to}
        orders={orders}
        can={{
          void: session.can("order.void"),
          refund: session.can("refund.create"),
          reprint: session.can("order.reprint"),
          money: session.can("money.view"),
        }}
        reasons={{
          void: VOID_REASONS,
          refund: REFUND_REASONS,
        }}
        context="pos"
      />
    </div>
  );
}
