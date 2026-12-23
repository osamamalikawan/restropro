import { printSale, type SaleSnapshot } from "@/lib/posPrint";

/** The parts of a sale (as /api/sales returns them) that an invoice needs. */
export type PrintableSale = {
  order_no: number | string;
  display_id?: string | null;
  order_type: string;
  area_id?: string | null;
  order_note?: string | null;
  item_notes?: { productId: string; note: string }[] | null;
  subtotal?: number | string | null;
  discount_amount?: number | string | null;
  delivery_charge?: number | string | null;
  service_charge?: number | string | null;
  tax?: number | string | null;
  fbr_fee?: number | string | null;
  pra_invoice_no?: string | null;
  pra_environment?: string | null;
  total: number | string;
  tables?: { number: number | string } | null;
  customers?: { name?: string | null; phone?: string | null; address?: string | null } | null;
  employees?: { name?: string | null } | null;
  sale_items: { product_id?: string; name: string; quantity: number; unit_price: number }[];
  sale_payments?: { method: string; amount: number | string }[] | null;
};

const TYPE_LABEL: Record<string, string> = { dine_in: "Dine in", takeaway: "Takeaway", delivery: "Delivery" };

type Ctx = {
  paper: string;
  receipt: { name: string; address: string; phone: string; header: string; footer: string; template: string; fbr: SaleSnapshot["fbr"]; praOn: boolean; praEnv: string; kitchenPerItem: boolean };
  areaNames: Record<string, string>;
};
let cache: { at: number; ctx: Ctx } | null = null;

/** Restaurant details, paper size and delivery area names, read once a minute. */
export async function getReceiptContext(): Promise<Ctx> {
  if (cache && Date.now() - cache.at < 60_000) return cache.ctx;
  const ctx: Ctx = { paper: "80", receipt: { name: "", address: "", phone: "", header: "", footer: "", template: "classic", fbr: null, praOn: false, praEnv: "sandbox", kitchenPerItem: false }, areaNames: {} };
  try {
    const d = await (await fetch("/api/settings")).json();
    const st = d.settings ?? {};
    if (st.paper_width) ctx.paper = String(st.paper_width);
    ctx.receipt = {
      name: d.restaurant?.name ?? "",
      address: d.restaurant?.address ?? "",
      phone: d.restaurant?.phone ?? "",
      header: st.receipt_header ?? "",
      footer: st.receipt_footer ?? "",
      template: String(st.receipt_template ?? "classic"),
      fbr: st.fbr_enabled ? { enabled: true, ntn: st.fbr_ntn ?? "", strn: st.fbr_strn ?? "", posId: st.fbr_pos_id ?? "" } : null,
      praOn: st.pra_enabled === true,
      kitchenPerItem: st.kitchen_slip_per_item === true,
      praEnv: String(st.pra_environment ?? "sandbox"),
    };
  } catch {
    /* print without the header rather than not at all */
  }
  try {
    const d = await (await fetch("/api/delivery-areas")).json();
    ctx.areaNames = Object.fromEntries((d.areas ?? []).map((a: { id: string; name: string }) => [a.id, a.name]));
  } catch {
    /* ignore */
  }
  cache = { at: Date.now(), ctx };
  return ctx;
}

export function toSnapshot(s: PrintableSale, ctx: Ctx, withHeader = true): SaleSnapshot {
  const notes = s.item_notes ?? [];
  const isDelivery = s.order_type === "delivery";
  return {
    restaurantName: withHeader ? ctx.receipt.name : "",
    address: withHeader ? ctx.receipt.address : "",
    phone: withHeader ? ctx.receipt.phone : "",
    header: withHeader ? ctx.receipt.header : "",
    footer: withHeader ? ctx.receipt.footer : "",
    paper: ctx.paper,
    cashier: s.employees?.name ?? "",
    orderTypeLabel: (TYPE_LABEL[s.order_type] ?? s.order_type) + (s.tables?.number ? ` - Table ${s.tables.number}` : ""),
    customerName: s.customers?.name ?? "",
    customerPhone: s.customers?.phone ?? "",
    items: s.sale_items.map((i) => ({ name: i.name, qty: i.quantity, price: i.unit_price, note: notes.find((n) => n.productId === i.product_id)?.note })),
    orderNote: s.order_note ?? "",
    deliveryAddress: isDelivery ? s.customers?.address ?? "" : "",
    deliveryArea: isDelivery && s.area_id ? ctx.areaNames[s.area_id] ?? "" : "",
    discount: Number(s.discount_amount) || 0,
    subtotal: Number(s.subtotal) || 0,
    delivery: Number(s.delivery_charge) || 0,
    taxLabel: "Tax",
    tax: Number(s.tax) || 0,
    fee: Number(s.fbr_fee) || 0,
    serviceCharge: Number(s.service_charge) || 0,
    serviceLabel: "Service charge",
    total: Number(s.total) || 0,
    payments: (s.sale_payments ?? []).map((p) => ({ method: p.method, amount: Number(p.amount) || 0 })),
    template: ctx.receipt.template,
    kitchenPerItem: ctx.receipt.kitchenPerItem,
    fbr: ctx.receipt.fbr,
    pra: ctx.receipt.praOn ? { invoiceNo: s.pra_invoice_no ?? null, environment: s.pra_invoice_no ? s.pra_environment ?? ctx.receipt.praEnv : ctx.receipt.praEnv } : null,
  };
}

/** Customer invoice or kitchen slip for a saved sale: the receipt printer in the desktop app, the print dialog on the web. */
export async function printSavedSale(s: PrintableSale, kind: "invoice" | "kitchen") {
  const ctx = await getReceiptContext();
  await printSale(kind, toSnapshot(s, ctx, kind === "invoice"), s.display_id ?? s.order_no);
}
