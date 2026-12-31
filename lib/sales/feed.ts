import type { createAdminClient } from "@/lib/supabase/admin";
import { tryRpc } from "@/lib/supabase/rpc";

type Admin = ReturnType<typeof createAdminClient>;
export type FeedView = "full" | "kitchen";
export type Feed = { version: string; rows: any[]; hasMore: boolean };

// The last answer per restaurant on this server instance. It is never served without asking the
// database first ("is this still the current version?"), so it cannot go stale; it only saves
// downloading the same rows again. The key starts with the restaurant id from the signed session.
const cache = new Map<string, Feed>();
const MAX_ENTRIES = 50;

/** null = migration 0036 is not applied (or the call failed): run the plain query. */
export async function readSalesFeed(admin: Admin, restaurantId: string, limit: number, view: FeedView): Promise<Feed | null> {
  const key = `${restaurantId}:${view}:${limit}`;
  const hit = cache.get(key);
  const r = await tryRpc<{ version: string; unchanged?: boolean; rows?: any[]; has_more?: boolean }>(admin, "rp_sales_feed", {
    p_restaurant_id: restaurantId,
    p_limit: limit,
    p_view: view,
    p_known: hit?.version ?? null,
  });
  if (!r.ok) return null;
  if (r.data.unchanged && hit) return hit;
  const feed: Feed = { version: r.data.version, rows: r.data.rows ?? [], hasMore: r.data.has_more === true };
  cache.delete(key);
  cache.set(key, feed);
  if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value as string);
  return feed;
}

const KEEP_COMPLETED_MS = 2 * 3_600_000;

/** PostgREST `or` filter: not completed, or completed recently (cancelled ones are excluded separately). */
export function kitchenOpenFilter(now = Date.now()): string {
  const since = new Date(now - KEEP_COMPLETED_MS).toISOString();
  return `kitchen_status.is.null,kitchen_status.neq.Completed,kitchen_status_at.gte.${since},and(kitchen_status_at.is.null,created_at.gte.${since})`;
}

// ---- fallback for the kitchen view when the function isn't there: same trimming, done here
const SALE = ["id", "order_no", "display_id", "order_note", "item_notes", "order_type", "status", "kitchen_status", "kitchen_status_at",
  "delivery_charge", "created_at", "rider_employee_id", "rider_settlement_id", "area_id", "table_id", "subtotal", "tax", "total",
  "service_charge", "fbr_fee", "discount_amount", "pra_invoice_no", "pra_environment", "customers", "tables"];
const pick = (row: any, keys: string[]) => Object.fromEntries(keys.filter((k) => k in row).map((k) => [k, row[k]]));

export function toKitchenRows(rows: any[], now = Date.now()): any[] {
  return rows
    .filter((s) => s.status !== "cancelled" && !(s.kitchen_status === "Completed" && now - Date.parse(s.kitchen_status_at ?? s.created_at) > KEEP_COMPLETED_MS))
    .map((s) => ({
      ...pick(s, SALE),
      sale_items: (s.sale_items ?? []).map((i: any) => pick(i, ["product_id", "name", "unit_price", "quantity"])),
      sale_payments: (s.sale_payments ?? []).map((p: any) => pick(p, ["method", "amount"])),
    }));
}
