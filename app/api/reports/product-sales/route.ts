import { NextResponse } from "next/server";
import { requireStaffSession } from "@/lib/auth/require-staff";
import { createAdminClient } from "@/lib/supabase/admin";

/** Quantity and amount sold per menu product, ?from= & ?to= (ISO date-times, inclusive). Admin/Manager. */
export async function GET(req: Request) {
  const session = await requireStaffSession();
  if (!session) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  if (session.role !== "admin" && session.role !== "manager") return NextResponse.json({ error: "Not permitted" }, { status: 403 });

  const sp = new URL(req.url).searchParams;
  const iso = (v: string | null) => (v && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
  const admin = createAdminClient();
  const args = { p_restaurant_id: session.restaurantId, p_from: iso(sp.get("from")), p_to: iso(sp.get("to")) };

  const rows: unknown[] = [];
  for (let start = 0; start < 10_000; start += 1000) {
    const { data, error } = await admin.rpc("product_sales_summary", args).range(start, start + 999);
    if (error) {
      const missing = /product_sales_summary/.test(error.message);
      return NextResponse.json({ error: missing ? "Run migration 0035_product_sales_summary.sql in Supabase first" : error.message }, { status: 500 });
    }
    rows.push(...(data ?? []));
    if ((data ?? []).length < 1000) break;
  }
  return NextResponse.json({ products: rows });
}
