import type { createAdminClient } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof createAdminClient>;
export type SaleLine = { productId?: string | null; name: string; price: number; qty: number; listPrice?: number };
export type ItemProblem = { error: string; code: "item_removed" | "price_changed" | "check_failed"; status: number };

const same = (a: unknown, b: unknown) => Math.abs(Number(a) - Number(b)) < 0.005;

/** Before money moves: are these items still on this restaurant's menu, and was the POS showing the
 *  current price? It reads the database every time, never a cache. It changes no amount.
 *
 *  listPrice = the menu price the POS was showing. A different `price` is a price the cashier typed
 *  (POS control "edit price", which is set per device, so it can't be judged here).
 *  original = the lines already on an order being edited: they keep their old price, and a removed
 *  product can stay at (or below) the quantity it had. */
export async function checkSaleItems(
  admin: Admin,
  restaurantId: string,
  items: SaleLine[],
  original: { product_id: string | null; unit_price: number; quantity: number }[] = []
): Promise<ItemProblem | null> {
  const ids = [...new Set(items.map((i) => i.productId).filter((x): x is string => !!x))];
  if (ids.length === 0) return null;
  const read = (cols: string) => admin.from("products").select(cols).eq("restaurant_id", restaurantId).in("id", ids);
  let res = await read("id, price, deleted_at");
  if (res.error && /deleted_at/.test(res.error.message)) res = await read("id, price"); // migration 0018 not run
  if (res.error) return { error: "Couldn't check the menu prices. Please try again.", code: "check_failed", status: 503 };
  const menu = new Map((res.data as unknown as { id: string; price: number; deleted_at?: string | null }[]).map((p) => [p.id, p]));

  const total = (rows: { id: string | null | undefined; qty: unknown }[], id: string) => rows.reduce((t, r) => t + (r.id === id ? Number(r.qty) || 0 : 0), 0);
  for (const line of items) {
    const id = line.productId;
    if (!id) continue;
    const product = menu.get(id);
    if (!product || product.deleted_at) {
      const before = total(original.map((o) => ({ id: o.product_id, qty: o.quantity })), id);
      if (before > 0 && total(items.map((i) => ({ id: i.productId, qty: i.qty })), id) <= before + 0.0001) continue;
      return { error: `"${line.name}" is no longer on the menu. Remove it from the order.`, code: "item_removed", status: 409 };
    }
    if (original.some((o) => o.product_id === id && same(o.unit_price, line.price))) continue;
    if (!same(line.listPrice ?? line.price, product.price)) {
      return { error: `The price of "${line.name}" is now Rs ${Number(product.price)}. Check the order and try again.`, code: "price_changed", status: 409 };
    }
  }
  return null;
}
