import { applyDevicePra } from "./device";
import type { SupabaseClient } from "@supabase/supabase-js";
import { postToPra, type PraEnvironment } from "./client";
import { buildPraInvoice, validateInput } from "./payload";
import { praPaymentMode, praTaxPct } from "./payment";

export type FiscalOutcome = {
  status: "sent" | "already" | "failed" | "skipped";
  invoiceNo: string | null;
  environment?: PraEnvironment;
  error?: string;
};

type Settings = {
  pra_enabled?: boolean | null;
  pra_environment?: string | null;
  pra_pct_code?: string | null;
  pra_pos_id?: string | null;
  pra_access_token?: string | null;
  cash_tax_rate?: unknown;
  card_tax_rate?: unknown;
  tax_rate?: unknown;
};

const CLAIM_STALE_MS = 2 * 60 * 1000;
const env = (v: unknown): PraEnvironment => (v === "production" ? "production" : "sandbox");

/** Reports one finished (fully paid) sale to PRA, once. Safe to call again: a sale that already has its invoice
 *  number is returned as "already", and two calls at the same moment cannot both post. The outcome is stored on
 *  the sale (pra_status / pra_invoice_no / pra_error) so a failed one can be retried later. */
export async function fiscalizeSale(admin: SupabaseClient, restaurantId: string, saleId: string, opts: { timeoutMs?: number } = {}): Promise<FiscalOutcome> {
  const { data: st } = await admin.from("restaurant_settings").select("*").eq("restaurant_id", restaurantId).maybeSingle();
  const { data: till } = await admin.from("sales").select("device_id").eq("id", saleId).eq("restaurant_id", restaurantId).maybeSingle();
  const s = await applyDevicePra(admin, (st ?? {}) as Settings, till?.device_id);
  if (s.pra_enabled !== true) return { status: "skipped", invoiceNo: null };
  const environment = env(s.pra_environment);

  const { data: sale, error: loadErr } = await admin
    .from("sales")
    .select("*, customers(name, phone), sale_items(product_id, name, unit_price, quantity), sale_payments(method, amount)")
    .eq("id", saleId)
    .eq("restaurant_id", restaurantId)
    .maybeSingle();
  if (loadErr) return { status: "failed", invoiceNo: null, error: /pra_/.test(loadErr.message) ? "Run migration 0031_pra_invoicing.sql in Supabase first" : loadErr.message };
  if (!sale) return { status: "skipped", invoiceNo: null, error: "Order not found" };
  if (sale.pra_invoice_no) return { status: "already", invoiceNo: sale.pra_invoice_no, environment: env(sale.pra_environment) };
  if (sale.status !== "completed") return { status: "skipped", invoiceNo: null, error: sale.status === "unpaid" ? "Not fully paid yet" : "Order is not completed" };

  // claim it: only one caller may post this sale
  const staleBefore = new Date(Date.now() - CLAIM_STALE_MS).toISOString();
  const { data: claimed } = await admin
    .from("sales")
    .update({ pra_status: "sending", pra_attempted_at: new Date().toISOString() })
    .eq("id", saleId)
    .is("pra_invoice_no", null)
    .or(`pra_status.is.null,pra_status.neq.sending,pra_attempted_at.lt.${staleBefore}`)
    .select("id")
    .maybeSingle();
  if (!claimed) return { status: "skipped", invoiceNo: null, error: "Another request is sending this order to PRA" };

  const fail = async (error: string): Promise<FiscalOutcome> => {
    await admin.from("sales").update({ pra_status: "failed", pra_error: error.slice(0, 500) }).eq("id", saleId);
    return { status: "failed", invoiceNo: null, error };
  };

  // each till has its own POS ID: a desktop till uses its device's, the web till uses the one in Settings
  let posId = s.pra_pos_id ?? "";
  let token = s.pra_access_token ?? "";
  if (sale.device_id) {
    const { data: dev } = await admin.from("devices").select("pra_pos_id, pra_access_token").eq("id", sale.device_id).maybeSingle();
    posId = dev?.pra_pos_id ?? "";
    token = dev?.pra_access_token ?? "";
  }
  if (!String(posId).trim()) return fail(sale.device_id ? "This till has no PRA POS ID. Add it in Settings > PRA invoicing." : "The web till has no PRA POS ID. Add it in Settings > PRA invoicing.");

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
  if (bad) return fail(bad);

  const { invoice, totals } = buildPraInvoice(input);
  // The invoice must add up to what the customer was charged (the FBR fee, if any, is not part of a PRA invoice).
  const billed = Math.round((Number(sale.total) - (Number(sale.fbr_fee) || 0)) * 100) / 100;
  if (Math.abs(billed - totals.bill) > 0.5) {
    return fail(`Not sent: the bill total (${billed}) does not match its tax breakdown (${totals.bill}). Edit and re-save the order, or ask support.`);
  }

  const result = await postToPra({ env: environment, token, invoice, timeoutMs: opts.timeoutMs });
  if (!result.ok) {
    await admin
      .from("sales")
      .update({ pra_status: "failed", pra_error: result.error.slice(0, 500), pra_pos_id: String(posId), pra_usin: invoice.USIN, pra_environment: environment, pra_payload: invoice })
      .eq("id", saleId);
    return { status: "failed", invoiceNo: null, error: result.error };
  }
  const { error: saveErr } = await admin
    .from("sales")
    .update({
      pra_invoice_no: result.invoiceNumber,
      pra_status: "sent",
      pra_error: null,
      pra_environment: environment,
      pra_pos_id: String(posId),
      pra_usin: invoice.USIN,
      pra_payload: invoice,
      pra_posted_at: new Date().toISOString(),
    })
    .eq("id", saleId);
  if (saveErr) console.error("PRA invoice number could not be stored", saleId, result.invoiceNumber, saveErr.message);
  return { status: "sent", invoiceNo: result.invoiceNumber, environment };
}

/** Sends the paid sales that are still waiting or failed (newest 7 days), oldest first. */
export async function fiscalizeOpen(admin: SupabaseClient, restaurantId: string, limit = 25): Promise<{ sent: number; failed: number; left: number; lastError?: string }> {
  const since = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
  const { data: rows } = await admin
    .from("sales")
    .select("id")
    .eq("restaurant_id", restaurantId)
    .eq("status", "completed")
    .is("pra_invoice_no", null)
    .in("pra_status", ["pending", "sending", "failed"])
    .gte("created_at", since)
    .order("created_at", { ascending: true })
    .limit(limit + 1);
  const ids = (rows ?? []).map((r) => r.id as string);
  let sent = 0;
  let failed = 0;
  let lastError: string | undefined;
  for (const id of ids.slice(0, limit)) {
    const r = await fiscalizeSale(admin, restaurantId, id, { timeoutMs: 12000 });
    if (r.status === "sent" || r.status === "already") sent++;
    else if (r.status === "failed") {
      failed++;
      lastError = r.error;
    }
  }
  return { sent, failed, left: Math.max(0, ids.length - limit), lastError };
}

/** A tiny sandbox invoice (1 item, Rs 100) so a till's POS ID and token can be checked without ringing up a sale. */
export async function sendTestInvoice(admin: SupabaseClient, restaurantId: string, deviceId: string | null) {
  const { data: st } = await admin.from("restaurant_settings").select("*").eq("restaurant_id", restaurantId).maybeSingle();
  const s = await applyDevicePra(admin, (st ?? {}) as Settings, deviceId);
  if (env(s.pra_environment) !== "sandbox") return { ok: false as const, error: "Test invoices are only sent while the environment is Sandbox." };
  let posId = s.pra_pos_id ?? "";
  let token = s.pra_access_token ?? "";
  if (deviceId) {
    const { data: dev } = await admin.from("devices").select("pra_pos_id, pra_access_token").eq("id", deviceId).eq("restaurant_id", restaurantId).maybeSingle();
    posId = dev?.pra_pos_id ?? "";
    token = dev?.pra_access_token ?? "";
  }
  if (!String(posId).trim()) return { ok: false as const, error: "Enter the POS ID for this till first." };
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
  if (bad) return { ok: false as const, error: bad };
  const { invoice } = buildPraInvoice(input);
  const r = await postToPra({ env: "sandbox", token, invoice, timeoutMs: 15000 });
  return r.ok ? { ok: true as const, invoiceNumber: r.invoiceNumber, message: r.message } : { ok: false as const, error: r.error };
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
