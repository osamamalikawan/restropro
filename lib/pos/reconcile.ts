// agreed = the line was already on an order now being edited: its price was agreed when it was taken
type Line = { productId?: string | null; name: string; price: number; listPrice?: number; agreed?: boolean };
type MenuItem = { id: string; price: number; is_available?: boolean };

const same = (a: number, b: number) => Math.abs(a - b) < 0.005;

/** Bring the open order up to date with a changed menu.
 *  - A line still at the menu price it was added with takes the new price. A price the cashier typed stays.
 *  - Agreed lines (already on the order being edited) keep their prices; lines added now follow the menu.
 *  - Removed and unavailable items are reported, never silently dropped from the order.
 *  Returns the same array when nothing changed. */
export function reconcileCart<T extends Line>(cart: T[], menu: MenuItem[], opts: { priceEditable: boolean }) {
  const byId = new Map(menu.map((p) => [p.id, p]));
  const changes: string[] = [];
  const removed: string[] = [];
  const unavailable: string[] = [];
  let touched = false;
  const next = cart.map((line) => {
    if (!line.productId) return line;
    const item = byId.get(line.productId);
    if (!item) {
      if (!line.agreed) removed.push(line.name);
      return line;
    }
    if (item.is_available === false) unavailable.push(line.name);
    const price = Number(item.price);
    // a ticket held before this update has no listPrice: with price editing off its price was the menu price
    const seen = line.listPrice ?? (opts.priceEditable || line.agreed ? undefined : line.price);
    if (seen !== undefined && same(seen, price) && line.listPrice !== undefined) return line;
    touched = true;
    if (line.agreed) return { ...line, listPrice: price };
    if (seen !== undefined && same(seen, price)) return { ...line, listPrice: price };
    if (seen !== undefined && same(line.price, seen)) {
      changes.push(`${line.name}: Rs ${line.price} → Rs ${price}`);
      return { ...line, price, listPrice: price };
    }
    if (!same(line.price, price)) changes.push(`${line.name}: menu price is now Rs ${price}, this order keeps Rs ${line.price}`);
    return { ...line, listPrice: price };
  });
  return { cart: touched ? next : cart, changes, removed, unavailable };
}
