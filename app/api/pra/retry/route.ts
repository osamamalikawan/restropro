import { NextResponse } from "next/server";
import { requireStaffSession } from "@/lib/auth/require-staff";
import { createAdminClient } from "@/lib/supabase/admin";
import { hasModuleAccess } from "@/lib/permissions";
import { fiscalizeOpen } from "@/lib/pra/fiscalize";

/** Sends the paid sales of the last 7 days that are still waiting for (or failed to get) a PRA invoice number. */
export async function POST() {
  const session = await requireStaffSession();
  if (!session) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  if (!(await hasModuleAccess(session.restaurantId, session.role, "settings"))) {
    return NextResponse.json({ error: "Not permitted to change settings" }, { status: 403 });
  }
  const r = await fiscalizeOpen(createAdminClient(), session.restaurantId, 25);
  return NextResponse.json({ success: true, ...r });
}
