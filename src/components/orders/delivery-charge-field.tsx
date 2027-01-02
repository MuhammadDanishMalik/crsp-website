"use client";
import { DELIVERY_MAX } from "@/lib/domain/delivery";
import { Input } from "@/components/ui/input";

/** The delivery charge of an order that is already saved. `value` is in paisa; the same limit as on a new order (Rs 500). */
export function DeliveryChargeField({ value, onChange }: { value: number; onChange: (paisa: number) => void }) {
  return (
    <div className="flex items-center justify-between gap-2 pb-1">
      <label htmlFor="edit-delivery-charge" className="text-sm font-semibold">Delivery charge (Rs)</label>
      <Input id="edit-delivery-charge" inputMode="numeric" className="w-28 text-right text-lg font-bold" value={String(value / 100)} onFocus={(e) => e.target.select()}
        onChange={(e) => onChange(Math.min(Number(e.target.value.replace(/\D/g, "") || 0) * 100, DELIVERY_MAX))} />
    </div>
  );
}
