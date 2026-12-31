import { NextResponse } from "next/server";
import { requireStaffSession } from "@/lib/auth/require-staff";
import { createAdminClient } from "@/lib/supabase/admin";
import { hasModuleAccess } from "@/lib/permissions";
import { applyPosEdit } from "@/lib/sales/edit";
import { checkSaleItems } from "@/lib/sales/check-items";
import { fiscalizeSale, praLock } from "@/lib/pra/fiscalize";

/** See edit_sale() migration — restores stock for the original line items, applies the new
 *  item list, deducts stock again, and recomputes subtotal/tax/total + the linked accounts
 *  row, mirroring the prototype's openEditOrder()/saveOrderEdit(). */
export async function POST(req: Request) {
  const session = await requireStaffSession();
  if (!session) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  if (!(await hasModuleAccess(session.restaurantId, session.role, "sales"))) {
    return NextResponse.json({ error: "Not permitted" }, { status: 403 });
  }

  const body = (await req.json().catch(() => ({}))) as {
    saleId?: string;
    items?: { productId: string; name: string; price: number; qty: number }[];
    deliveryCharge?: number;
    /** Sent by the POS when an order is edited there: everything the POS screen can change. When it is
     *  absent (the old edit popup) only the items / delivery charge change, exactly as before. */
    pos?: {
      orderType?: string;
      tableId?: string | null;
      areaId?: string | null;
      serviceCharge?: number;
      fbrFee?: number;
      discount?: number;
      orderNote?: string;
      itemNotes?: { productId: string; name: string; note: string }[];
    };
  };
  const { saleId, items, deliveryCharge, pos } = body;
  if (!saleId) return NextResponse.json({ error: "saleId is required" }, { status: 400 });
  if (!items || items.length === 0) return NextResponse.json({ error: "Order must have at least one item" }, { status: 400 });

  const admin = createAdminClient();

  const locked = await praLock(admin, session.restaurantId, saleId);
  if (locked) return NextResponse.json({ error: locked, code: "pra_locked" }, { status: 409 });

  const { data: before, error: beforeError } = await admin
    .from("sales")
    .select("sale_items(product_id, unit_price, quantity)")
    .eq("id", saleId)
    .eq("restaurant_id", session.restaurantId)
    .maybeSingle();
  if (beforeError || !before) return NextResponse.json({ error: beforeError ? "Couldn't read the order. Please try again." : "Sale not found" }, { status: beforeError ? 503 : 404 });
  const problem = await checkSaleItems(admin, session.restaurantId, items, (before.sale_items ?? []) as never);
  if (problem) return NextResponse.json({ error: problem.error, code: problem.code }, { status: problem.status });

  const { data: settings } = await admin
    .from("restaurant_settings")
    .select("tax_rate")
    .eq("restaurant_id", session.restaurantId)
    .single();
  const taxRate = settings ? Number(settings.tax_rate) / 100 : 0.05;

  const { data, error } = await admin.rpc("edit_sale", {
    p_sale_id: saleId,
    p_restaurant_id: session.restaurantId,
    p_items: items.map(({ productId, name, price, qty }) => ({ productId, name, price, qty })),
    p_tax_rate: taxRate,
    p_delivery_charge: deliveryCharge ?? null,
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  if (pos) {
    const failed = await applyPosEdit(admin, session.restaurantId, saleId, items, deliveryCharge ?? 0, pos);
    if (failed) return NextResponse.json({ error: failed }, { status: 400 });
  }

  // PRA: an order edited in the POS that is now fully paid and was never reported gets reported now
  const pra = pos ? await fiscalizeSale(admin, session.restaurantId, saleId, { timeoutMs: 8000 }) : null;
  return NextResponse.json({
    success: true,
    sale: data?.[0] ?? null,
    praInvoiceNo: pra?.invoiceNo ?? null,
    praStatus: pra?.status ?? null,
  });
}
