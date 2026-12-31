import { useCallback, useEffect, useState } from "react";
import { conditionalGet } from "@/lib/conditional-get";
import { ORDERS_POLL_MS, ordersUrl } from "@/lib/orders-poll";

export type ActiveOrder = {
  id: string;
  order_no: number;
  display_id?: string | null;
  order_note?: string | null;
  pra_invoice_no?: string | null;
  pra_environment?: string | null;
  item_notes?: { productId: string; name: string; note: string }[] | null;
  order_type: "dine_in" | "takeaway" | "delivery";
  status: "completed" | "unpaid" | "cancelled";
  kitchen_status: "New" | "Preparing" | "Completed";
  created_at: string;
  table_id?: string | null;
  area_id?: string | null;
  subtotal?: number | null;
  tax?: number | null;
  total?: number | null;
  service_charge?: number | null;
  fbr_fee?: number | null;
  discount_amount?: number | null;
  delivery_charge?: number | null;
  customers: { name: string; phone?: string | null; address?: string | null } | null;
  tables: { number: string } | null;
  employees: { name: string } | null;
  sale_items: { product_id: string; name: string; unit_price: number; quantity: number }[];
  sale_payments?: { method: string; amount: number }[] | null;
};

// An order nobody marked done within this long is treated as forgotten and drops off the rail
// (it is still on the Ticket Rail page).
const MAX_AGE_MS = 12 * 60 * 60 * 1000;

/** Orders that are still being made (kitchen status New or Preparing), refreshed every few seconds. */
export function useActiveOrders(enabled: boolean) {
  const [orders, setOrders] = useState<ActiveOrder[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");

  const [get] = useState(() => conditionalGet(ordersUrl()));

  const load = useCallback(async (fresh = true) => {
    try {
      const res = await get(fresh);
      const data = res.data;
      if (res.ok) {
        const cutoff = Date.now() - MAX_AGE_MS;
        const list = ((data.sales ?? []) as ActiveOrder[]).filter(
          (s) => s.status !== "cancelled" && s.kitchen_status !== "Completed" && new Date(s.created_at).getTime() >= cutoff
        );
        setOrders(list);
        setError("");
      }
    } catch {
      // offline and nothing cached: keep what is on screen
    }
    setLoaded(true);
  }, [get]);

  useEffect(() => {
    if (!enabled) return;
    load();
    // this list is not an alert (NewOrderAlert does that), so a hidden tab can rest until it is looked at again
    const id = setInterval(() => !document.hidden && load(false), ORDERS_POLL_MS);
    const wake = () => {
      if (!document.hidden) load();
    };
    window.addEventListener("focus", wake);
    document.addEventListener("visibilitychange", wake);
    return () => {
      clearInterval(id);
      window.removeEventListener("focus", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [enabled, load]);

  /** Mark the order done: it leaves the list straight away, and is put back if the save fails. */
  const markDone = useCallback(
    async (id: string) => {
      setOrders((prev) => prev.filter((o) => o.id !== id));
      try {
        const res = await fetch("/api/sales/kitchen-status", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ saleId: id, kitchenStatus: "Completed" }),
        });
        if (!res.ok) {
          const msg = (await res.json().catch(() => ({}))).error || "Couldn't mark the order done";
          await load();
          setError(msg);
        }
      } catch {
        await load();
        setError("No connection. The order was not marked done.");
      }
    },
    [load]
  );

  /** Drop an order from the list right away (e.g. after it was cancelled). */
  const removeLocal = useCallback((id: string) => setOrders((prev) => prev.filter((o) => o.id !== id)), []);

  return { orders, loaded, error, reload: () => load(), markDone, removeLocal };
}
