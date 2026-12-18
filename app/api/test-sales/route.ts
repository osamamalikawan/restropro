import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireStaffSession } from "@/lib/auth/require-staff";
import { hasModuleAccess } from "@/lib/permissions";

/**
 * "Test sale" log (FBR sandbox testing). A test sale is NOT a sale: it goes into public.test_sales only,
 * so it can never reach Sales, Accounts, stock, shifts or the dashboard totals. It is accepted only while
 * Settings -> FBR environment is "sandbox", and rows are append-only (no edit / delete here).
 */
export async function POST(req: Request) {
  const session = await requireStaffSession();
  if (!session) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  if (!(await hasModuleAccess(session.restaurantId, session.role, "pos"))) {
    return NextResponse.json({ error: "Not permitted" }, { status: 403 });
  }

  const b = (await req.json().catch(() => ({}))) as {
    orderType?: string;
    items?: { name?: string; price?: number; qty?: number }[];
    total?: number;
  };
  if (!Array.isArray(b.items) || b.items.length === 0) {
    return NextResponse.json({ error: "Test sale must have at least one item" }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data: st } = await admin
    .from("restaurant_settings")
    .select("fbr_environment")
    .eq("restaurant_id", session.restaurantId)
    .maybeSingle();
  if (st?.fbr_environment !== "sandbox") {
    return NextResponse.json({ error: "Test sales are only available while FBR is set to Sandbox" }, { status: 403 });
  }

  const items = b.items.map((i) => ({ name: String(i.name ?? ""), price: Number(i.price) || 0, qty: Number(i.qty) || 0 }));
  const { error } = await admin.from("test_sales").insert({
    restaurant_id: session.restaurantId,
    cashier_employee_id: session.employeeId,
    order_type: b.orderType ?? null,
    items,
    total: Number(b.total) || items.reduce((t, i) => t + i.price * i.qty, 0),
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ success: true });
}

/** The visible log of every test sale (newest first), for managers. */
export async function GET() {
  const session = await requireStaffSession();
  if (!session) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  if (!(await hasModuleAccess(session.restaurantId, session.role, "settings"))) {
    return NextResponse.json({ error: "Not permitted" }, { status: 403 });
  }
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("test_sales")
    .select("id, created_at, order_type, items, total, cashier_employee_id")
    .eq("restaurant_id", session.restaurantId)
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ testSales: data ?? [] });
}
