import { applyDevicePra } from "@/lib/pra/device";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveTill } from "@/lib/pra/till";

/** The PRA POS ID + access token of THIS device's till (a desktop device, or the browser's web till).
 *  Every device is set up on its own; the token is write-only: only whether one is saved and its last 4 characters come back. */
const hint = (t: string | null | undefined) => (t ? `••••${String(t).slice(-4)}` : "");

export async function GET(req: Request) {
  const g = await resolveTill(req);
  if ("error" in g) return g.error;
  const admin = createAdminClient();
  const rid = g.session.restaurantId;

  const { data: base } = await admin.from("restaurant_settings").select("*").eq("restaurant_id", rid).maybeSingle();
  const cfg = await applyDevicePra(admin, (base ?? {}) as Record<string, unknown>, g.deviceId);
  const own = { enabled: cfg.pra_enabled === true, environment: String(cfg.pra_environment ?? "sandbox"), pctCode: String(cfg.pra_pct_code ?? "98012000") };

  if (g.deviceId) {
    const { data: d } = await admin.from("devices").select("*").eq("id", g.deviceId).maybeSingle();
    const row = (d ?? {}) as Record<string, unknown>;
    const name = String(row.device_name ?? row.name ?? "").trim();
    return NextResponse.json({
      till: {
        ...own,
        kind: "device",
        label: `This desktop till${name ? ` (${name})` : ""}${row.device_no ? ` D${row.device_no}` : ""}`,
        posId: String(row.pra_pos_id ?? ""),
        hasToken: !!row.pra_access_token,
        tokenHint: hint(row.pra_access_token as string | null),
      },
    });
  }
  const { data: st } = await admin.from("restaurant_settings").select("pra_pos_id, pra_access_token").eq("restaurant_id", rid).maybeSingle();
  return NextResponse.json({
    till: { ...own, kind: "web", label: "This browser (web till)", posId: st?.pra_pos_id ?? "", hasToken: !!st?.pra_access_token, tokenHint: hint(st?.pra_access_token) },
  });
}

export async function POST(req: Request) {
  const g = await resolveTill(req);
  if ("error" in g) return g.error;
  const rid = g.session.restaurantId;
  const body = (await req.json().catch(() => ({}))) as { posId?: string; token?: string; clearToken?: boolean; enabled?: boolean; environment?: string; pctCode?: string };

  const posId = String(body.posId ?? "").trim();
  if (posId && !/^\d{1,15}$/.test(posId)) return NextResponse.json({ error: "The POS ID is a number (digits only)" }, { status: 400 });
  const patch: Record<string, unknown> = { pra_pos_id: posId || null };
  if (body.clearToken) patch.pra_access_token = null;
  else if (typeof body.token === "string" && body.token.trim()) patch.pra_access_token = body.token.trim();

  if (typeof body.enabled === "boolean") patch.pra_enabled = body.enabled;
  if (body.environment === "sandbox" || body.environment === "production") patch.pra_environment = body.environment;
  if (body.pctCode !== undefined) {
    if (!/^\d{8}$/.test(body.pctCode)) return NextResponse.json({ error: "The PCT code must be 8 digits" }, { status: 400 });
    patch.pra_pct_code = body.pctCode;
  }

  const admin = createAdminClient();
  const { error } = g.deviceId
    ? await admin.from("devices").update(patch).eq("id", g.deviceId).eq("restaurant_id", rid)
    : await admin.from("restaurant_settings").upsert({ restaurant_id: rid, ...patch, updated_at: new Date().toISOString() });
  if (error) {
    if (/pra_enabled|pra_environment|pra_pct_code/.test(error.message)) {
      return NextResponse.json({ error: "Run migration 0033_device_pra_remove_fbr.sql in Supabase first" }, { status: 500 });
    }
    const missing = /pra_pos_id|pra_access_token/.test(error.message);
    return NextResponse.json({ error: missing ? "Run migration 0031_pra_invoicing.sql in Supabase first" : error.message }, { status: missing ? 500 : 400 });
  }
  return NextResponse.json({ success: true });
}
