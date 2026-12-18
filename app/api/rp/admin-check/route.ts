import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { verifyPin } from "@/lib/auth/pin";
import { corsHeaders, preflight } from "@/lib/rp-cors";

export const dynamic = "force-dynamic";

// Used by the RestroPro client app before it lets someone change which server it connects to: only an administrator's PIN
// opens that. After 5 wrong PINs from one address, that address is locked out for 15 minutes.
// The client app's own pages call this from another origin, so it answers CORS (see lib/rp-cors.ts).
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000;
const fails = new Map<string, { n: number; until: number }>();

export function OPTIONS(req: Request) {
  return preflight(req);
}

export async function POST(req: Request) {
  const headers = corsHeaders(req);
  const reply = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers });

  const slug = process.env.RP_LOCAL_SLUG;
  if (!slug) return reply({ error: "Not available." }, 404);

  const who = req.headers.get("cf-connecting-ip") || (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "lan";
  const f = fails.get(who);
  if (f && f.until > Date.now()) return reply({ error: "Too many wrong PINs. Try again in 15 minutes." }, 429);

  let pin = "";
  try { pin = String((await req.json())?.pin ?? ""); } catch { /* handled below */ }
  if (!/^\d{4}$/.test(pin)) return reply({ error: "Enter the 4-digit administrator PIN." }, 400);

  const admin = createAdminClient();
  const { data: rest } = await admin.from("restaurants").select("id").eq("slug", slug).maybeSingle();
  if (!rest) return reply({ error: "Restaurant not found." }, 404);
  const { data: admins } = await admin.from("employees").select("pin_hash").eq("restaurant_id", rest.id).eq("role", "admin").eq("status", "active");
  for (const a of admins ?? []) {
    if (a.pin_hash && (await verifyPin(pin, a.pin_hash))) {
      fails.delete(who);
      return reply({ ok: true });
    }
  }
  const n = (f?.n ?? 0) + 1;
  fails.set(who, n >= MAX_FAILS ? { n: 0, until: Date.now() + LOCK_MS } : { n, until: 0 });
  return reply({ error: "Wrong administrator PIN." }, 401);
}
