import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveTill } from "@/lib/pra/till";
import { sendTestInvoice } from "@/lib/pra/fiscalize";

/** Sends one tiny sandbox invoice (1 item, Rs 100) for THIS device's till, to prove its POS ID and token work. */
export async function POST(req: Request) {
  const g = await resolveTill(req);
  if ("error" in g) return g.error;
  const r = await sendTestInvoice(createAdminClient(), g.session.restaurantId, g.deviceId);
  return NextResponse.json(r, { status: r.ok ? 200 : 400 });
}
