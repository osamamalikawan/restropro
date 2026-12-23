import type { PraPaymentMode } from "./payment";

/** The invoice document PRA's IMS API expects (spec v1.2, section 7 and the 2026 POS Component manual, section 6). */
export type PraInvoiceItem = {
  ItemCode: string;
  ItemName: string;
  Quantity: number;
  PCTCode: string;
  TaxRate: number;
  SaleValue: number; // value the tax is calculated on (after the item's share of the discount)
  TotalAmount: number; // SaleValue + TaxCharged
  TaxCharged: number;
  Discount: number;
  FurtherTax: number;
  InvoiceType: number;
  RefUSIN: string | null;
};
export type PraInvoice = {
  InvoiceNumber: string;
  POSID: number;
  USIN: string;
  DateTime: string;
  BuyerPNTN?: string;
  BuyerCNIC?: string;
  BuyerName: string;
  BuyerPhoneNumber: string;
  TotalBillAmount: number;
  TotalQuantity: number;
  TotalSaleValue: number;
  TotalTaxCharged: number;
  Discount: number;
  FurtherTax: number;
  PaymentMode: number;
  RefUSIN: string | null;
  InvoiceType: number;
  Items: PraInvoiceItem[];
};

export type PraSaleInput = {
  posId: string | number;
  usin: string;
  dateTime: Date | string;
  buyer?: { name?: string | null; phone?: string | null; cnic?: string | null; pntn?: string | null };
  items: { code: string; name: string; qty: number; unitPrice: number }[];
  /** discount taken off the items before tax */
  discount: number;
  serviceCharge: number;
  deliveryCharge: number;
  /** the tax the bill actually charged (it is shared out over the lines so the totals match the bill) */
  tax: number;
  taxRatePct: number;
  paymentMode: PraPaymentMode;
  pctCode: string;
  invoiceType?: 1 | 2 | 3;
  refUsin?: string | null;
};

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Shares `total` out over `weights` in proportion, in steps of 1 / 10^decimals, so the parts add up to
 *  `total` exactly (largest remainder). */
export function allocate(total: number, weights: number[], decimals = 2): number[] {
  if (weights.length === 0) return [];
  const f = 10 ** decimals;
  const T = Math.round(total * f);
  const W = weights.reduce((a, b) => a + b, 0);
  if (T <= 0 || W <= 0) return weights.map(() => 0);
  const raw = weights.map((w) => (T * w) / W);
  const base = raw.map((x) => Math.floor(x));
  let left = T - base.reduce((a, b) => a + b, 0);
  const order = raw.map((x, i) => ({ i, frac: x - Math.floor(x) })).sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; left > 0 && k < order.length; k++, left--) base[order[k].i]++;
  return base.map((x) => x / f);
}

/** "2026-12-22 14:05:09" in Pakistan time (the server clock is UTC). */
export function praDateTime(d: Date | string): string {
  const date = typeof d === "string" ? new Date(d) : d;
  return date.toLocaleString("sv-SE", { timeZone: "Asia/Karachi" }).replace("T", " ");
}

export function validateInput(i: PraSaleInput): string | null {
  if (!/^\d{1,15}$/.test(String(i.posId).trim())) return "The PRA POS ID must be a number";
  if (!i.usin) return "Missing invoice number (USIN)";
  if (i.items.length === 0) return "The order has no items";
  if (!/^\d{8}$/.test(i.pctCode)) return "The PCT code must be 8 digits (9801.2000 is entered as 98012000)";
  return null;
}

export function buildPraInvoice(i: PraSaleInput): { invoice: PraInvoice; totals: { sale: number; tax: number; discount: number; bill: number } } {
  const invoiceType = i.invoiceType ?? 1;
  const refUsin = invoiceType === 1 ? null : i.refUsin ?? null;

  type Line = { code: string; name: string; qty: number; gross: number; isItem: boolean };
  const lines: Line[] = i.items.map((x) => ({
    code: String(x.code).slice(0, 50),
    name: String(x.name).trim().slice(0, 150) || "Item",
    qty: x.qty,
    gross: r2(x.qty * x.unitPrice),
    isItem: true,
  }));
  if (i.serviceCharge > 0) lines.push({ code: "SERVICE", name: "Service charge", qty: 1, gross: r2(i.serviceCharge), isItem: false });
  if (i.deliveryCharge > 0) lines.push({ code: "DELIVERY", name: "Delivery charge", qty: 1, gross: r2(i.deliveryCharge), isItem: false });

  // discount: shared over the item lines only (the charges are not discounted)
  const itemGross = lines.map((l) => (l.isItem ? l.gross : 0));
  const discParts = allocate(Math.min(i.discount, itemGross.reduce((a, b) => a + b, 0)), itemGross, 2);
  const saleValue = lines.map((l, k) => r2(l.gross - discParts[k]));
  const taxParts = allocate(i.tax, saleValue, Number.isInteger(i.tax) ? 0 : 2);

  const items: PraInvoiceItem[] = lines.map((l, k) => ({
    ItemCode: l.code,
    ItemName: l.name,
    Quantity: l.qty,
    PCTCode: i.pctCode,
    TaxRate: i.taxRatePct,
    SaleValue: saleValue[k],
    TotalAmount: r2(saleValue[k] + taxParts[k]),
    TaxCharged: taxParts[k],
    Discount: discParts[k],
    FurtherTax: 0,
    InvoiceType: invoiceType,
    RefUSIN: refUsin,
  }));

  const sum = (f: (x: PraInvoiceItem) => number) => r2(items.reduce((t, x) => t + f(x), 0));
  const totals = { sale: sum((x) => x.SaleValue), tax: sum((x) => x.TaxCharged), discount: sum((x) => x.Discount), bill: sum((x) => x.TotalAmount) };

  const phone = String(i.buyer?.phone ?? "").replace(/\D/g, "").slice(0, 20);
  const invoice: PraInvoice = {
    InvoiceNumber: "",
    POSID: Number(String(i.posId).trim()),
    USIN: String(i.usin).slice(0, 50),
    DateTime: praDateTime(i.dateTime),
    BuyerName: String(i.buyer?.name ?? "").trim().slice(0, 150),
    BuyerPhoneNumber: phone,
    ...(i.buyer?.cnic ? { BuyerCNIC: String(i.buyer.cnic).replace(/\D/g, "").slice(0, 13) } : {}),
    ...(i.buyer?.pntn ? { BuyerPNTN: String(i.buyer.pntn).slice(0, 9) } : {}),
    TotalBillAmount: totals.bill,
    TotalQuantity: sum((x) => x.Quantity),
    TotalSaleValue: totals.sale,
    TotalTaxCharged: totals.tax,
    Discount: totals.discount,
    FurtherTax: 0,
    PaymentMode: i.paymentMode,
    RefUSIN: refUsin,
    InvoiceType: invoiceType,
    Items: items,
  };
  return { invoice, totals };
}
