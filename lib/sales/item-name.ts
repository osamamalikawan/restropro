/** Item names with numbers the cashier may change on the POS, e.g. "انڈا شامی ( 1 انڈا 2 شامی )".
 *  Only whole numbers with a space on BOTH sides are editable. The product itself is never changed:
 *  the edited name lives on the cart line, then on the invoice and the saved sale. */
const NUMBER = /(?<=\s)(\d+)(?=\s)/;

/** Text and numbers in turn: even positions are text, odd positions are editable numbers. */
export const splitName = (name: string): string[] => name.split(NUMBER);
export const hasEditableNumbers = (name: string): boolean => NUMBER.test(name);

type Note = { productId: string; note: string; name?: string };

/** The note of a saved sale line. The same product can be on two lines with different numbers, so match
 *  the name too; fall back to the product alone only when it is on one line. */
export function noteForItem(notes: Note[], item: { product_id?: string; name: string }, items: { product_id?: string }[]): string | undefined {
  const exact = notes.find((n) => n.productId === item.product_id && n.name === item.name);
  if (exact) return exact.note;
  if (items.filter((i) => i.product_id === item.product_id).length > 1) return undefined;
  return notes.find((n) => n.productId === item.product_id)?.note;
}
