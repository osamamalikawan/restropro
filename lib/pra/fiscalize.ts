import { readSettingsRow } from "@/lib/settings-row";
import { applyDevicePra } from "./device";
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildPraInvoice, validateInput, type PraInvoice } from "./payload";
import { praPaymentMode, praTaxPct } from "./payment";
import type { PraEnvironment } from "./client";

// Only the desktop app talks to PRA. The server never does: it marks paid desktop sales as waiting and builds
// their invoices, which the till fetches from /api/device/pra.

export type FiscalOutcome = {
  status: "sent" | "already" | "failed" | "skipped" | "pending";
  invoiceNo: string | null;
  environment?: PraEnvironment;
  error?: string;
};

export type Settings = {
  pra_enabled?: boolean | null;
  pra_environment?: string | null;
  pra_pct_code?: string | null;
  cash_tax_rate?: unknown;
  card_tax_rate?: unknown;
  tax_rate?: unknown;
};

export const praEnv = (v: unknown): PraEnvironment => (v === "production" ? "production" : "sandbox");

export async function praSettings(admin: SupabaseClient, restaurantId: string, deviceId: string): Promise<Settings> {
  const { data } = await readSettingsRow(admin as never, restaurantId);
  return applyDevicePra(admin, (data ?? {}) as Settings, deviceId);
}

/** Marks a fully paid desktop sale as waiting for its till to send it. Web sales are never reported. */
export async function fiscalizeSale(admin: SupabaseClient, restaurantId: string, saleId: string, _opts: { timeoutMs?: number } = {}): Promise<FiscalOutcome> {
  const { data: sale } = await admin.from("sales").select("device_id, status, pra_invoice_no, pra_environment").eq("id", saleId).eq("restaurant_id", restaurantId).maybeSingle();
  if (!sale?.device_id) return { status: "skipped", invoiceNo: null };
  if (sale.pra_invoice_no) return { status: "already", invoiceNo: sale.pra_invoice_no, environment: praEnv(sale.pra_environment) };
  const s = await praSettings(admin, restaurantId, sale.device_id);
  if (s.pra_enabled !== true || sale.status !== "completed") return { status: "skipped", invoiceNo: null };
  await admin.from("sales").update({ pra_status: "pending", pra_error: null }).eq("id", saleId).is("pra_invoice_no", null).or("pra_status.is.null,pra_status.neq.sending");
  return { status: "pending", invoiceNo: null };
}

/** The PRA invoice for one sale (loaded with customers, sale_items and sale_payments), or why it can't be built. */
export function buildSaleInvoice(sale: any, s: Settings, posId: string): { invoice: PraInvoice } | { error: string } {
  const payments = ((sale.sale_payments ?? []) as { method: string; amount: number }[]).map((p) => ({ method: p.method, amount: Number(p.amount) || 0 }));
  const primary = [...payments].sort((a, b) => b.amount - a.amount)[0]?.method ?? "Cash";
  const items = ((sale.sale_items ?? []) as { product_id: string | null; name: string; unit_price: number; quantity: number }[]).map((x) => ({
    code: x.product_id ?? "ITEM",
    name: x.name,
    qty: Number(x.quantity) || 0,
    unitPrice: Number(x.unit_price) || 0,
  }));

  const input = {
    posId,
    usin: String(sale.display_id ?? sale.order_no),
    dateTime: sale.created_at as string,
    buyer: { name: sale.customers?.name, phone: sale.customers?.phone },
    items,
    discount: Number(sale.discount_amount) || 0,
    serviceCharge: Number(sale.service_charge) || 0,
    deliveryCharge: Number(sale.delivery_charge) || 0,
    tax: Number(sale.tax) || 0,
    taxRatePct: praTaxPct(primary, s),
    paymentMode: praPaymentMode(payments),
    pctCode: (s.pra_pct_code ?? "98012000").replace(/\D/g, ""),
  };
  const bad = validateInput(input);
  if (bad) return { error: bad };

  const { invoice, totals } = buildPraInvoice(input);
  // The invoice must add up to what the customer was charged (the FBR fee, if any, is not part of a PRA invoice).
  const billed = Math.round((Number(sale.total) - (Number(sale.fbr_fee) || 0)) * 100) / 100;
  if (Math.abs(billed - totals.bill) > 0.5) {
    return { error: `Not sent: the bill total (${billed}) does not match its tax breakdown (${totals.bill}). Edit and re-save the order, or ask support.` };
  }

  return { invoice };
}

/** A Rs 100 invoice to check a till's POS ID and token. */
export function buildTestInvoice(s: Settings, posId: string): { invoice: PraInvoice } | { error: string } {
  const input = {
    posId,
    usin: `TEST-${Date.now()}`,
    dateTime: new Date(),
    items: [{ code: "TEST", name: "Test item", qty: 1, unitPrice: 100 }],
    discount: 0,
    serviceCharge: 0,
    deliveryCharge: 0,
    tax: 16,
    taxRatePct: 16,
    paymentMode: 1 as const,
    pctCode: (s.pra_pct_code ?? "98012000").replace(/\D/g, ""),
  };
  const bad = validateInput(input);
  return bad ? { error: bad } : { invoice: buildPraInvoice(input).invoice };
}

/** An order already reported to PRA's LIVE system can't be edited or cancelled here: PRA wants a credit invoice for that
 *  (not built yet). Sandbox invoices carry no legal weight, so they stay editable. Returns the reason, or null. */
export async function praLock(admin: SupabaseClient, restaurantId: string, saleId: string): Promise<string | null> {
  const { data } = await admin.from("sales").select("pra_invoice_no, pra_environment").eq("id", saleId).eq("restaurant_id", restaurantId).maybeSingle();
  if (data?.pra_invoice_no && data.pra_environment === "production") {
    return `This order was already reported to PRA (invoice ${data.pra_invoice_no}). PRA does not allow it to be changed or cancelled directly: it needs a credit invoice, which Restro Pro does not issue yet.`;
  }
  return null;
}
