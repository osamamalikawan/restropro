/** The one place the bill maths lives (POS screen, checkout API, device upload, order edit).
 *  Discount comes off the items BEFORE tax. With PRA invoicing on, the service charge and the delivery
 *  charge are taxable too (they are sent to PRA as invoice lines), so they join the tax base. */
export type BillInput = {
  subtotal: number;
  discount: number;
  serviceCharge: number;
  deliveryCharge: number;
  fee: number; // FBR invoicing fee (never taxed)
  pct: number;
  taxExtras: boolean;
};

export function computeBill(i: BillInput) {
  const net = i.subtotal - i.discount;
  const base = net + (i.taxExtras ? i.serviceCharge + i.deliveryCharge : 0);
  const tax = Math.round((base * i.pct) / 100);
  const total = Math.round((net + i.serviceCharge + i.deliveryCharge + i.fee + tax) * 100) / 100;
  return { net, base, tax, total };
}

/** create_sale() (a database function we don't change) taxes the items only. This is the extra tax
 *  to add on top of it so the sale ends up with computeBill(...).tax. */
export function extraTaxOnCharges(i: Omit<BillInput, "fee" | "taxExtras">) {
  const itemTax = Math.round(((i.subtotal - i.discount) * i.pct) / 100);
  const { tax } = computeBill({ ...i, fee: 0, taxExtras: true });
  return { tax, extraTax: tax - itemTax };
}
