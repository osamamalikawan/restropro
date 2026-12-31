import { NextResponse } from "next/server";
import { requireStaffSession } from "@/lib/auth/require-staff";
import { createAdminClient } from "@/lib/supabase/admin";
import { listProducts } from "@/lib/products-query";
import { tryRpc } from "@/lib/supabase/rpc";
import { etagMatches } from "@/lib/http-etag";

export async function GET(req: Request) {
  const session = await requireStaffSession();
  if (!session) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const admin = createAdminClient();
  // Version first, then the rows: a change in between only means one extra download next time.
  const v = await tryRpc<string>(admin, "rp_products_version", { p_restaurant_id: session.restaurantId });
  const headers: Record<string, string> = { "cache-control": "private, no-store" };
  if (v.ok && v.data) {
    headers.etag = `"products-${session.restaurantId}-${v.data}"`;
    if (etagMatches(req.headers.get("if-none-match"), headers.etag)) return new NextResponse(null, { status: 304, headers });
  }
  const { data, error } = await listProducts(admin, session.restaurantId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 }); // no ETag on a failure
  return NextResponse.json({ products: data }, { headers });
}

export async function POST(req: Request) {
  const session = await requireStaffSession();
  if (!session) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  if (session.role !== "admin" && session.role !== "manager") {
    return NextResponse.json({ error: "Not permitted" }, { status: 403 });
  }

  const { op, row } = (await req.json().catch(() => ({}))) as { op?: string; row?: any };
  if (!op || !row) return NextResponse.json({ error: "op and row are required" }, { status: 400 });

  const admin = createAdminClient();
  if (op === "delete") {
    // Soft delete: hide it everywhere, keep the row so past sales and reports stay intact. Admin only.
    if (session.role !== "admin") return NextResponse.json({ error: "Only an admin can remove products" }, { status: 403 });
    const { error } = await admin
      .from("products")
      .update({ deleted_at: new Date().toISOString(), is_available: false, updated_at: new Date().toISOString() })
      .eq("id", row.id)
      .eq("restaurant_id", session.restaurantId);
    if (error) {
      const missing = /deleted_at/.test(error.message);
      return NextResponse.json({ error: missing ? "Run migration 0018_soft_delete_products.sql in Supabase first" : error.message }, { status: 500 });
    }
  } else {
    const { menu_categories, ...clean } = row; // drop the joined field if it came back around from a GET response
    const payload = { ...clean, restaurant_id: session.restaurantId, updated_at: new Date().toISOString() };
    if ("name_ur" in payload) payload.name_ur = typeof payload.name_ur === "string" && payload.name_ur.trim() ? payload.name_ur.trim() : null;
    const { error } = await admin.from("products").upsert(payload);
    if (error) {
      const missing = /name_ur/.test(error.message);
      return NextResponse.json({ error: missing ? "Run migration 0021_urdu_and_category_colors.sql in Supabase first" : error.message }, { status: 500 });
    }
  }
  return NextResponse.json({ success: true });
}
