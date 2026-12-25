import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireDevice } from "@/lib/auth/require-device";
import { buildSaleInvoice, buildTestInvoice, praEnv, praSettings } from "@/lib/pra/fiscalize";

type Result = { saleId?: string; ok?: boolean; invoiceNo?: string; error?: string; unsent?: boolean };

/** The desktop till's side of PRA: "claim" hands it invoices to send, "report" stores what PRA answered. */
export async function POST(req: Request) {
  const d = await requireDevice(req);
  if (!d.ok) return NextResponse.json({ error: d.error }, { status: d.status });
  const { deviceId, restaurantId } = d.device;
  const body = (await req.json().catch(() => ({}))) as { action?: string; retryFailed?: boolean; results?: Result[] };
  const admin = createAdminClient();

  if (body.action === "report") {
    for (const r of (body.results ?? []).slice(0, 100)) {
      if (!r.saleId) continue;
      const patch = r.ok && r.invoiceNo
        ? { pra_invoice_no: String(r.invoiceNo), pra_status: "sent", pra_error: null, pra_posted_at: new Date().toISOString() }
        // never reached PRA: safe to try again automatically
        : { pra_status: r.unsent ? "pending" : "failed", pra_error: String(r.error ?? "Failed").slice(0, 500) };
      const { error } = await admin.from("sales").update(patch).eq("id", r.saleId).eq("restaurant_id", restaurantId).eq("device_id", deviceId).is("pra_invoice_no", null);
      // the till keeps its results until we say they are stored
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ ok: true });
  }

  const s = await praSettings(admin, restaurantId, deviceId);
  const env = praEnv(s.pra_environment);
  const { data: dev } = await admin.from("devices").select("pra_pos_id, pra_access_token").eq("id", deviceId).maybeSingle();
  const posId = String(dev?.pra_pos_id ?? "").trim();
  const token = dev?.pra_access_token ?? "";

  if (body.action === "test") {
    if (env !== "sandbox") return NextResponse.json({ error: "Test invoices are only sent while the environment is Sandbox." }, { status: 400 });
    if (!posId) return NextResponse.json({ error: "Enter the POS ID for this till first." }, { status: 400 });
    const t = buildTestInvoice(s, posId);
    if ("error" in t) return NextResponse.json({ error: t.error }, { status: 400 });
    return NextResponse.json({ token, invoice: t.invoice });
  }

  if (s.pra_enabled !== true) return NextResponse.json({ enabled: false, env, jobs: [] });

  // "sending" is only retried by hand: PRA may already have that invoice.
  const states = body.retryFailed ? ["pending", "failed", "sending"] : ["pending"];
  const staleBefore = new Date(Date.now() - 2 * 60 * 1000).toISOString();
  const { data: rows, error } = await admin
    .from("sales")
    .select("*, customers(name, phone), sale_items(product_id, name, unit_price, quantity), sale_payments(method, amount)")
    .eq("restaurant_id", restaurantId)
    .eq("device_id", deviceId)
    .eq("status", "completed")
    .is("pra_invoice_no", null)
    .in("pra_status", states)
    .gte("created_at", new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString())
    .order("created_at", { ascending: true })
    .limit(10);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const jobs: { saleId: string; invoice: unknown }[] = [];
  for (const sale of rows ?? []) {
    if (sale.pra_status === "sending" && sale.pra_attempted_at > staleBefore) continue;
    const built = posId ? buildSaleInvoice(sale, s, posId) : { error: "This till has no PRA POS ID. Add it in Settings > PRA invoicing." };
    if ("error" in built) {
      await admin.from("sales").update({ pra_status: "failed", pra_error: built.error.slice(0, 500) }).eq("id", sale.id);
      continue;
    }
    const { data: claimed } = await admin
      .from("sales")
      .update({ pra_status: "sending", pra_attempted_at: new Date().toISOString(), pra_environment: env, pra_pos_id: posId, pra_usin: built.invoice.USIN, pra_payload: built.invoice })
      .eq("id", sale.id)
      .eq("pra_status", sale.pra_status)
      .is("pra_invoice_no", null)
      .select("id")
      .maybeSingle();
    if (claimed) jobs.push({ saleId: sale.id, invoice: built.invoice });
  }
  return NextResponse.json({ enabled: true, env, token, jobs });
}
