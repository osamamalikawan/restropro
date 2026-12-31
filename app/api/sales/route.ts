import { NextResponse } from "next/server";
import { requireStaffSession } from "@/lib/auth/require-staff";
import { createAdminClient } from "@/lib/supabase/admin";
import { hasModuleAccess } from "@/lib/permissions";
import { extraTaxOnCharges } from "@/lib/sales/bill";
import { praTaxPct } from "@/lib/pra/payment";
import { isCashMethod } from "@/lib/payment-class";
import { fiscalizeSale } from "@/lib/pra/fiscalize";
import { kitchenOpenFilter, readSalesFeed, toKitchenRows } from "@/lib/sales/feed";
import { etagMatches } from "@/lib/http-etag";
import { checkSaleItems } from "@/lib/sales/check-items";
import { readSettingsRow } from "@/lib/settings-row";
import { applyCustomerUpdate, applySaleExtras, discountTaxReduction, type CustomerUpdate } from "@/lib/sales/extras";

// NOTE: the order-edit handler that used to live in this file is in app/api/sales/edit/route.ts
// (that's where components/edit-order-modal.tsx posts to).

/** Sales list — used by Sales, Unpaid Orders, Ticket Rail, Customers and Dashboard.
 *  Paged so big histories load fast: ?limit (default 100, max 1000) &offset, plus optional
 *  filters ?status=unpaid|completed|cancelled, ?customerId=, ?q= (order # / customer name / phone).
 *  Returns { sales, hasMore } — one extra row is fetched to know whether another page exists,
 *  which avoids a slow exact COUNT on every request.
 *
 *  Polled by the kitchen screens: the plain first page is versioned (ETag / 304, and only downloaded
 *  from the database when it changed). ?view=kitchen = trimmed rows for Ticket Rail / Active Orders;
 *  ?view=cashiers = who rang up each order, for the Employees page.
 *  These are views of this route, not new paths, because the desktop app answers /api/sales from its
 *  own database when it is offline. */
export async function GET(req: Request) {
  const session = await requireStaffSession();
  if (!session) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const sp = new URL(req.url).searchParams;
  const limit = Math.min(Math.max(Number(sp.get("limit") ?? 100) || 100, 1), 1000);
  const offset = Math.max(Number(sp.get("offset") ?? 0) || 0, 0);
  const status = sp.get("status");
  const customerId = sp.get("customerId");
  const saleId = sp.get("id"); // one order (the POS loads it here to edit it)
  const q = (sp.get("q") ?? "").replace(/[,()%*\\]/g, " ").trim();

  const view = sp.get("view");
  const plain = !status && !customerId && !saleId && !q && offset === 0;

  const admin = createAdminClient();
  if (plain && view !== "cashiers" && limit <= 200) {
    const kind = view === "kitchen" ? "kitchen" : "full";
    const feed = await readSalesFeed(admin, session.restaurantId, limit, kind);
    if (feed) {
      const headers = { etag: `"${session.restaurantId}-${kind}-${limit}-${feed.version}"`, "cache-control": "private, no-store" };
      if (etagMatches(req.headers.get("if-none-match"), headers.etag)) return new NextResponse(null, { status: 304, headers });
      return NextResponse.json({ sales: feed.rows, hasMore: feed.hasMore }, { headers });
    }
  }

  let query = admin
    .from("sales")
    .select(view === "cashiers" ? "id, cashier_employee_id, status" : "*, customers(name, phone, address), tables(number), sale_items(*), sale_payments(*)")
    .eq("restaurant_id", session.restaurantId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false });

  if (status && ["completed", "unpaid", "cancelled"].includes(status)) query = query.eq("status", status);
  if (customerId) query = query.eq("customer_id", customerId);
  if (saleId) {
    if (!/^[0-9a-f-]{32,36}$/i.test(saleId)) return NextResponse.json({ sales: [], hasMore: false });
    query = query.eq("id", saleId);
  }

  if (q) {
    const { data: cust } = await admin
      .from("customers")
      .select("id")
      .eq("restaurant_id", session.restaurantId)
      .or(`name.ilike.%${q}%,phone.ilike.%${q}%`)
      .limit(200);
    const ids = (cust ?? []).map((c) => c.id);
    const asNumber = /^\d+$/.test(q) ? Number(q) : null;
    const parts: string[] = [];
    if (asNumber !== null) parts.push(`order_no.eq.${asNumber}`);
    if (ids.length) parts.push(`customer_id.in.(${ids.join(",")})`);
    if (parts.length === 0) return NextResponse.json({ sales: [], hasMore: false });
    query = query.or(parts.join(","));
  }

  // kitchen view without migration 0036: the same filter, in the query, so it runs before the limit
  const unfiltered = query;
  if (view === "kitchen") query = query.neq("status", "cancelled").or(kitchenOpenFilter());
  let { data, error } = await query.range(offset, offset + limit); // limit + 1 rows
  if (error && view === "kitchen" && /kitchen_status/.test(error.message)) ({ data, error } = await unfiltered.range(offset, offset + limit));
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const rows: any[] = data ?? [];
  const page = rows.slice(0, limit);
  return NextResponse.json({ sales: view === "kitchen" ? toKitchenRows(page) : page, hasMore: rows.length > limit });
}

/** POS checkout — the atomic create_sale() Postgres function (stock, payments, customer
 *  auto-create and the accounts entry all happen in one transaction). */
const cleanMoney = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 && n < 10_000_000 ? Math.round(n * 100) / 100 : 0;
};

export async function POST(req: Request) {
  const session = await requireStaffSession();
  if (!session) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const b = (await req.json().catch(() => ({}))) as {
    orderType?: string;
    items?: { productId: string; name: string; price: number; qty: number }[];
    payments?: { method: string; amount: number }[];
    taxMethod?: string;
    tableId?: string | null;
    areaId?: string | null;
    deliveryCharge?: number;
    customerId?: string | null;
    customerName?: string;
    customerPhone?: string;
    customerAddress?: string;
    serviceCharge?: number; // dine-in service charge shown on the bill
    fbrFee?: number; // FBR invoicing fee shown on the bill
    customerUpdate?: CustomerUpdate; // edited details of the selected existing customer
    discount?: number; // money off the item subtotal, before tax
    discountPercent?: number;
    orderNote?: string;
    itemNotes?: { productId: string; name: string; note: string }[];
  };
  if (!b.items || b.items.length === 0) {
    return NextResponse.json({ error: "Order must have at least one item" }, { status: 400 });
  }
  if (!["dine_in", "takeaway", "delivery"].includes(b.orderType ?? "")) {
    return NextResponse.json({ error: "Invalid order type" }, { status: 400 });
  }

  const admin = createAdminClient();

  // The tax rate is read here, not trusted from the browser. Cash vs card follows the payment
  // method that carries the most money (or the method selected, when nothing is paid yet).
  // permission check and settings read are independent: run them together (one round trip less)
  const [allowed, { data: st }, problem] = await Promise.all([
    hasModuleAccess(session.restaurantId, session.role, "pos"),
    readSettingsRow(admin, session.restaurantId),
    checkSaleItems(admin, session.restaurantId, b.items), // removed items / out-of-date prices
  ]);
  if (!allowed) return NextResponse.json({ error: "Not permitted" }, { status: 403 });
  if (problem) return NextResponse.json({ error: problem.error, code: problem.code }, { status: problem.status });
  const items = b.items.map(({ productId, name, price, qty }) => ({ productId, name, price, qty }));
  const payments = b.payments ?? [];
  const method = [...payments].sort((a, c) => c.amount - a.amount)[0]?.method ?? b.taxMethod ?? "Cash";
  const legacy = st?.tax_rate != null ? Number(st.tax_rate) : 5;
  // PRA invoicing on: cards, wallets and QR get the lower (digital) rate, everything else the cash rate
  const praOn = st?.pra_enabled === true;
  const pct = praOn
    ? praTaxPct(method, st)
    : isCashMethod(method)
      ? st?.cash_tax_rate != null ? Number(st.cash_tax_rate) : legacy
      : st?.card_tax_rate != null ? Number(st.card_tax_rate) : legacy;

  const { data, error } = await admin.rpc("create_sale", {
    p_restaurant_id: session.restaurantId,
    p_cashier_employee_id: session.employeeId,
    p_order_type: b.orderType,
    p_items: items,
    p_payments: payments,
    p_tax_rate: pct / 100,
    p_table_id: b.tableId || null,
    p_area_id: b.areaId || null,
    p_delivery_charge: b.orderType === "delivery" ? b.deliveryCharge ?? 0 : 0,
    p_customer_id: b.customerId || null,
    p_customer_name: b.customerName || null,
    p_customer_phone: b.customerPhone || null,
    p_customer_address: b.customerAddress || null,
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  const r = Array.isArray(data) ? data[0] : data;
  const paid = payments.reduce((t, p) => t + (Number(p.amount) || 0), 0);

  // The discount is an admin switch (Settings -> POS controls); when it is off, any discount sent is ignored.
  const discountOn = st?.show_discount !== false;
  const { discount, taxReduction } = discountOn ? discountTaxReduction(b.items, b.discount, pct) : { discount: 0, taxReduction: 0 };
  // PRA: the service and delivery charges are taxable, and the sale stores its real tax
  const praExtras = praOn
    ? extraTaxOnCharges({
        subtotal: (b.items as { price?: unknown; qty?: unknown }[]).reduce((t, i) => t + (Number(i.price) || 0) * (Number(i.qty) || 0), 0),
        discount,
        serviceCharge: cleanMoney(b.serviceCharge),
        deliveryCharge: b.orderType === "delivery" ? cleanMoney(b.deliveryCharge) : 0,
        pct,
      })
    : null;
  const [done] = await Promise.all([
    applySaleExtras(
      admin,
      session.restaurantId,
      { orderNo: r.order_no, total: Number(r.total), status: r.status, balance: Number(r.balance ?? 0) },
      {
        serviceCharge: b.serviceCharge,
        fbrFee: b.fbrFee,
        discount,
        taxReduction,
        discountPercent: b.discountPercent,
        orderNote: b.orderNote,
        itemNotes: b.itemNotes,
        ...(praExtras ? { extraTax: praExtras.extraTax, tax: praExtras.tax } : {}),
      },
      paid
    ),
    applyCustomerUpdate(admin, session.restaurantId, b.customerId, b.customerUpdate),
  ]);

  // PRA: a fully paid sale is reported right away so the receipt can carry the PRA invoice number + QR
  const pra = praOn && done.saleId && done.status === "completed" ? await fiscalizeSale(admin, session.restaurantId, done.saleId, { timeoutMs: 8000 }) : null;
  return NextResponse.json({
    success: true,
    orderNo: done.orderNo,
    total: done.total,
    status: done.status,
    balance: done.balance,
    saleId: done.saleId,
    praInvoiceNo: pra?.invoiceNo ?? null,
    praStatus: pra?.status ?? null,
    praError: pra?.status === "failed" ? pra.error : undefined,
  });
}
