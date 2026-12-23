import { NextResponse } from "next/server";
import { requireStaffSession } from "@/lib/auth/require-staff";
import { createAdminClient } from "@/lib/supabase/admin";
import { hasModuleAccess } from "@/lib/permissions";
import { fiscalizeSale } from "@/lib/pra/fiscalize";

/** (Re)sends one paid order to PRA, e.g. the "Retry" next to an order that has no PRA invoice number yet. */
export async function POST(req: Request) {
  const session = await requireStaffSession();
  if (!session) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const allowed = (await hasModuleAccess(session.restaurantId, session.role, "sales")) || (await hasModuleAccess(session.restaurantId, session.role, "pos"));
  if (!allowed) return NextResponse.json({ error: "Not permitted" }, { status: 403 });
  const { saleId } = (await req.json().catch(() => ({}))) as { saleId?: string };
  if (!saleId) return NextResponse.json({ error: "saleId is required" }, { status: 400 });
  const r = await fiscalizeSale(createAdminClient(), session.restaurantId, saleId, { timeoutMs: 15000 });
  return NextResponse.json(r);
}
