"use client";
import { withDevice } from "@/lib/device-settings";
import { useEffect, useMemo, useRef, useState } from "react";
import { useConfirm } from "@/components/ui/confirm-dialog";
import Link from "next/link";
import { ArrowLeft, ChevronDown, Copy, Minus, PanelLeft, PanelTop, Pause, Plus, Search, ShoppingBag, Trash2, X } from "lucide-react";
import { LoadingOverlay, PageLoader, Spinner } from "@/components/ui/loading";
import { ThemeToggle } from "@/components/theme-toggle";
import { readFast, pullAndCache, startBackgroundSync, onLocalChange } from "@/lib/sync";
import { reconcileCart } from "@/lib/pos/reconcile";
import { printSale, type SaleSnapshot, type SaveAction } from "@/lib/posPrint";
import { invoke } from "@tauri-apps/api/core";
import { ClockOutDialog } from "@/components/clock-out-dialog";
import { SessionHeartbeat } from "@/components/session-heartbeat";
import { NewOrderAlert } from "@/components/new-order-alert";
import { markOwnOrder } from "@/lib/order-alert";
import {
  getProducts,
  getTables,
  getAreas,
  getSettings,
  getPaymentMethods,
  searchCustomers as searchCustomersData,
  submitSale,
  isTauri,
} from "@/lib/posData";
import { displayName, hexToRgba, isHexColor } from "@/lib/urdu";
import { getPosLayout, type PosLayout } from "@/lib/pos-layout";
import { computeBill } from "@/lib/sales/bill";
import { isDigitalMethod } from "@/lib/pra/payment";
import { isCashMethod } from "@/lib/payment-class";
import { ActiveOrdersRail } from "./active-orders-rail";
import { QuickPanel } from "./quick-panel";
import { TableStrip } from "./table-strip";
import { QtyInput } from "./qty-input";
import { MoneyInput } from "./cart-line-inputs";
import { NameEditor } from "./name-editor";
import { hasEditableNumbers, noteForItem } from "@/lib/sales/item-name";
import { useShellControls } from "@/app/(restaurant)/shell-controls";
import { CancelOrderDialog, stageOf } from "@/components/cancel-order-dialog";
import { useActiveOrders, type ActiveOrder } from "./use-active-orders";

type Product = {
  id: string;
  name: string;
  name_ur?: string | null; // Urdu name, used when Settings -> Show item names in Urdu is on
  price: number;
  is_available: boolean;
  image_url?: string | null;
  sort_order?: number | null; // item order set on the Menu page (migration 0029)
  // joined by /api/products; supabase returns an object for many-to-one, handle an array defensively
  menu_categories?: CategoryRef | CategoryRef[] | null;
};
type CategoryRef = { name: string; name_ur?: string | null; sort_order?: number; color?: string | null }; // name_ur: Urdu category name (migration 0022)
// listPrice = the menu price this line was showing; a different `price` was typed by the cashier
type CartLine = { id: string; productId: string; name: string; price: number; qty: number; note?: string; listPrice?: number; agreed?: boolean };
type Table = { id: string; number: string; seats: number };
type Area = { id: string; name: string; delivery_fee: number };
type OrderType = "dine_in" | "takeaway" | "delivery";
type Customer = { id: string; name: string; phone: string; address?: string | null; area_id?: string | null };
type PayRow = { id: number; method: string; amount: string };
type PosSettings = {
  cashTaxRate: number; // percent
  cardTaxRate: number; // percent
  serviceChargeRate: number; // percent, applied to dine-in orders (Settings -> Default dine-in service charge)
  receiptTemplate: string; // classic | modern | minimal | bold
  showKitchenPrint: boolean;
  kitchenPerItem: boolean; // Settings -> POS controls -> separate kitchen slip per item
  showPrintInvoice: boolean;
  showDiscount: boolean; // Settings -> POS controls -> Allow discounts at checkout
  priceEditable: boolean; // Settings -> POS controls -> Edit price in cart
  qtyEditable: boolean; // Settings -> POS controls -> Type quantity in cart
  nameEditable: boolean; // Settings -> POS controls -> Edit item name in POS
  praEnabled: boolean; // Settings -> PRA invoicing: charges are taxable, receipts carry the PRA invoice number
  praEnvironment: string; // "sandbox" | "production"
  notePresets: string[]; // quick-note chips for order items (Settings -> Item note shortcuts)
  urdu: boolean; // Settings -> Show item names in Urdu
  receiptHeader: string;
  receiptFooter: string;
  paper: string;
};
type HeldTicket = {
  id: string;
  orderType: OrderType;
  tableId: string;
  areaId: string;
  deliveryCharge: number;
  cart: CartLine[];
  heldAt: number;
};

const fmt = (n: number) => n.toLocaleString("en-US");
const newLineId = () => Math.random().toString(36).slice(2, 10);
/** PRA note for a sale that is still unpaid: it gets its invoice number once it is fully paid. */
const balanceDueNote = (balance?: number) => ((balance ?? 0) > 0 ? "PRA invoice is issued once the order is fully paid" : "");
// Quantities can be fractions (0.7, 1.3); round to 2 decimals like the database so floats never leak into totals.
const round2 = (n: number) => Math.round(n * 100) / 100;
const lineAmount = (price: number, qty: number) => round2(price * qty);
const categoryOf = (p: Product) => {
  const mc = p.menu_categories;
  const name = Array.isArray(mc) ? mc[0]?.name : mc?.name;
  return name || "Other";
};
const categoryOrderOf = (p: Product) => {
  const mc = p.menu_categories;
  const o = Array.isArray(mc) ? mc[0]?.sort_order : mc?.sort_order;
  return typeof o === "number" ? o : Number.MAX_SAFE_INTEGER;
};
const categoryColorOf = (p: Product): string | null => {
  const mc = p.menu_categories;
  const c = Array.isArray(mc) ? mc[0]?.color : mc?.color;
  return isHexColor(c) ? c : null; // null = no colour chosen, so the POS keeps the theme colour
};
const categoryUrduOf = (p: Product): string => {
  const mc = p.menu_categories;
  const u = Array.isArray(mc) ? mc[0]?.name_ur : mc?.name_ur;
  return typeof u === "string" ? u.trim() : "";
};
/** POS menu text: centred, never smaller than 1.3rem. Change the number here to resize all item names. */
const ITEM_NAME_SIZE = "text-[1.3rem]";
const TYPE_TAG: Record<OrderType, string> = { dine_in: "Dine in", takeaway: "Takeaway", delivery: "Delivery" };
const BAR_BUTTON =
  "grid h-[42px] w-[42px] shrink-0 place-items-center rounded-xl border border-line bg-surface text-ink-mid transition-colors hover:border-chili-500 hover:text-ink-strong";
const LABEL = "block text-[11px] font-bold uppercase tracking-wide text-ink-faint";
// FIELD_BASE has no width so a caller can pick w-full / w-28 / flex-1 without the two fighting in CSS
const FIELD_BASE =
  "min-w-0 rounded-lg bg-raised border border-line px-3 py-2.5 text-sm outline-none focus:border-chili-500 transition-colors";
const FIELD = `w-full ${FIELD_BASE}`;

/** Themed select: native control (keeps mobile pickers) with the OS arrow replaced by ours. */
function SelectField({
  className = "",
  children,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement> & { children: React.ReactNode }) {
  return (
    <div className={`relative min-w-0 ${className}`}>
      <select {...props} className={`rp-select ${FIELD_BASE} w-full cursor-pointer appearance-none pr-9 disabled:opacity-60`}>
        {children}
      </select>
      <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-ink-faint" />
    </div>
  );
}

// Scoped to the POS (kept here so no global stylesheet / other page is touched). Uses the theme
// tokens, so it follows light/dark automatically.
const POS_CSS = `
.rp-scroll{scrollbar-width:thin;scrollbar-color:rgb(var(--line)) transparent}
.rp-scroll::-webkit-scrollbar{width:10px;height:10px}
.rp-scroll::-webkit-scrollbar-track{background:transparent}
.rp-scroll::-webkit-scrollbar-thumb{background:rgb(var(--line));border-radius:999px;border:3px solid transparent;background-clip:content-box}
.rp-scroll::-webkit-scrollbar-thumb:hover{background:rgb(var(--ink-faint));background-clip:content-box;border:3px solid transparent}
.rp-select option{background:rgb(var(--bg-surface));color:rgb(var(--ink-strong))}
`;

export function PosClient({
  restaurantId,
  restaurantName,
  cashierName,
  withShell = false,
  canCancel = true,
}: {
  restaurantId: string;
  restaurantName: string;
  cashierName: string;
  /** true when rendered inside the dashboard shell (sidebar + topbar) — the shell already
   *  provides the header/back navigation, so the POS drops its own top bar and fits under it. */
  withShell?: boolean;
  /** Orders-rail layout: may this person cancel an order from the edit panel? (admin / manager) */
  canCancel?: boolean;
}) {
  const { ask, tell, dialog } = useConfirm();
  const shell = useShellControls(); // null when there is no sidebar / top bar around the POS
  const [products, setProducts] = useState<Product[] | null>(null);
  const [tables, setTables] = useState<Table[]>([]);
  const [areas, setAreas] = useState<Area[]>([]);
  const [settings, setSettings] = useState<PosSettings>({
    cashTaxRate: 5,
    cardTaxRate: 5,
    serviceChargeRate: 0,
    receiptTemplate: "classic",
    showKitchenPrint: true,
    kitchenPerItem: false,
    showPrintInvoice: true,
    showDiscount: true,
    priceEditable: false,
    qtyEditable: true,
    nameEditable: false,
    praEnabled: false,
    praEnvironment: "sandbox",
    notePresets: [],
    urdu: false,
    receiptHeader: "",
    receiptFooter: "",
    paper: "80",
  }); // replaced with the tenant's real values once Settings loads
  // Order panel width (desktop / tablet): drag its left edge to resize; remembered on this device.
  const [sideWidth, setSideWidth] = useState(370);
  const [resizing, setResizing] = useState(false);
  useEffect(() => {
    const saved = Number(localStorage.getItem("rp_pos_side_w"));
    if (Number.isFinite(saved) && saved >= 300) setSideWidth(Math.min(saved, 720));
  }, []);
  const clampSide = (w: number) => Math.round(Math.max(300, Math.min(w, 720, window.innerWidth * 0.6)));
  // Layout chosen in Settings -> POS controls (per device): "classic" or "rail" (active orders column + inline checkout).
  const [layout, setLayout] = useState<PosLayout>("classic");
  useEffect(() => {
    const read = () => setLayout(getPosLayout());
    read();
    window.addEventListener("focus", read);
    window.addEventListener("storage", read);
    return () => {
      window.removeEventListener("focus", read);
      window.removeEventListener("storage", read);
    };
  }, []);
  const isRail = layout === "rail";
  const isQuick = layout === "quick";
  const [quickUnpaid, setQuickUnpaid] = useState(false); // Quick sale: "Unpaid" chip
  const [quickPrinting, setQuickPrinting] = useState(false); // Quick sale: which button shows the spinner
  // Active orders column width (rail layout, md and up): drag its right edge; remembered on this device.
  const [railWidth, setRailWidth] = useState(320);
  const [railResizing, setRailResizing] = useState(false);
  useEffect(() => {
    const saved = Number(localStorage.getItem("rp_pos_rail_w"));
    if (Number.isFinite(saved) && saved >= 260) setRailWidth(Math.min(saved, 480));
  }, []);
  const clampRail = (w: number) => Math.round(Math.max(260, Math.min(w, 480, window.innerWidth * 0.35)));
  const active = useActiveOrders(isRail);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelError, setCancelError] = useState("");
  const [clockOutOpen, setClockOutOpen] = useState(false); // desktop POS: "Clock out & switch cashier" popup
  const [profile, setProfile] = useState({ address: "", phone: "" });
  const [cart, setCart] = useState<CartLine[]>([]);
  const [orderType, setOrderType] = useState<OrderType>("takeaway");
  const [tableId, setTableId] = useState("");
  const [areaId, setAreaId] = useState("");
  const [deliveryCharge, setDeliveryCharge] = useState(0);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [paymentMethods, setPaymentMethods] = useState<string[]>(["Cash"]);
  const [payRows, setPayRows] = useState<PayRow[]>([{ id: 1, method: "Cash", amount: "" }]);
  const [custSearch, setCustSearch] = useState("");
  const [custResults, setCustResults] = useState<Customer[]>([]);
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [custName, setCustName] = useState("");
  const [custPhone, setCustPhone] = useState("");
  const [custAddress, setCustAddress] = useState("");
  const [orderNote, setOrderNote] = useState("");
  const [discountMode, setDiscountMode] = useState<"amount" | "percent">("amount");
  const [discountInput, setDiscountInput] = useState("");
  const [noteFor, setNoteFor] = useState<string | null>(null); // productId whose note popup is open
  const [noteDraft, setNoteDraft] = useState("");
  const [pendingAction, setPendingAction] = useState<SaveAction | null>(null);
  const [printNote, setPrintNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [lastReceipt, setLastReceipt] = useState<{ orderNo: number | string; total: number; balance: number; offline?: boolean; pra?: string } | null>(null);
  const saleIdRef = useRef<string>(typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Date.now()));
  const [error, setError] = useState("");

  // UI-only state (no effect on checkout payload)
  const [category, setCategory] = useState("All");
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [menuChanges, setMenuChanges] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const [sheetOpen, setSheetOpen] = useState(false); // mobile order sheet
  const [held, setHeld] = useState<HeldTicket[]>([]);
  const [heldLoaded, setHeldLoaded] = useState(false);
  const [isResumed, setIsResumed] = useState(false);
  // Editing a saved order (opened from Ticket Rail -> Edit, /pos?edit=<saleId>): the order's own data is loaded into
  // the cart and "Save changes" updates that order instead of creating a new one.
  const [editSale, setEditSale] = useState<{ id: string; label: string; kitchen?: string } | null>(null);
  const [editLoading, setEditLoading] = useState(false);
  const urlHandled = useRef(false);
  const [brokenImgs, setBrokenImgs] = useState<Record<string, true>>({});

  useEffect(() => {
    let cancelled = false;
    let stop = () => {};

    if (isTauri()) {
      // Desktop: the local database (filled by the Rust sync) is the only source. Re-read it
      // periodically so a sync that finishes while the screen is open shows up without a reload.
      const loadLocal = async () => {
        const [p, t, a] = await Promise.all([getProducts(), getTables(), getAreas()]);
        if (cancelled) return;
        setProducts(p);
        setTables(t.filter((x: any) => x.is_active !== false));
        setAreas(a.filter((x: any) => x.is_active !== false));
      };
      loadLocal().catch(() => {});
      const timer = setInterval(() => loadLocal().catch(() => {}), 20_000);
      stop = () => clearInterval(timer);
    } else {
      // the menu on screen follows the local copy whenever a sync changes it
      const off = onLocalChange("products", restaurantId, () => {
        readFast<Product>("products", restaurantId).then((p) => !cancelled && setProducts(p)).catch(() => {});
      });
      (async () => {
        const local = await readFast<Product>("products", restaurantId);
        if (!cancelled) setProducts(local);
        await pullAndCache("products", restaurantId);
        const refreshed = await readFast<Product>("products", restaurantId);
        if (!cancelled) setProducts(refreshed);
      })();
      const stopSync = startBackgroundSync("products", restaurantId);
      stop = () => {
        off();
        stopSync();
      };
      getTables().then((t) => !cancelled && setTables(t)).catch(() => {});
      getAreas().then((a) => !cancelled && setAreas(a.filter((x: any) => x.is_active !== false))).catch(() => {});
    }

    // Settings, payment methods and (on desktop) tables/areas are re-read regularly, so a change made
    // on the Settings page shows up here without reloading the POS.
    const loadSettings = () =>
      getSettings().then((d) => {
        if (cancelled) return;
        const st = withDevice(d.settings ?? {});
        const legacy = st.tax_rate != null ? Number(st.tax_rate) : 5; // older tenants only have a single tax_rate
        setSettingsLoaded(true);
        setSettings({
          cashTaxRate: st.cash_tax_rate != null ? Number(st.cash_tax_rate) : legacy,
          cardTaxRate: st.card_tax_rate != null ? Number(st.card_tax_rate) : legacy,
          serviceChargeRate: Number(st.service_charge_rate) || 0,
          receiptTemplate: String(st.receipt_template ?? "classic"),
          showKitchenPrint: st.pos_show_kitchen_print !== false,
          kitchenPerItem: st.kitchen_slip_per_item === true,
          showPrintInvoice: st.pos_show_print_invoice !== false,
          showDiscount: st.show_discount !== false,
          priceEditable: st.pos_price_editable === true,
          qtyEditable: st.pos_qty_editable !== false,
          nameEditable: st.pos_name_editable === true,
          praEnabled: st.pra_enabled === true,
          praEnvironment: String(st.pra_environment ?? "sandbox"),
          notePresets: Array.isArray(st.note_presets) ? st.note_presets.filter((x: unknown) => typeof x === "string") : [],
          urdu: st.urdu_enabled === true,
          receiptHeader: st.receipt_header ?? "",
          receiptFooter: st.receipt_footer ?? "",
          paper: String(st.paper_width ?? "80"),
        });
        setProfile({ address: d.restaurant?.address ?? "", phone: d.restaurant?.phone ?? "" });
      });
    let methodsInit = false;
    const loadMethods = () =>
      getPaymentMethods().then((methods) => {
        if (cancelled) return;
        const names = methods.map((m) => m.name);
        if (!names.length) return;
        setPaymentMethods((prev) => (prev.join("|") === names.join("|") ? prev : names));
        if (!methodsInit) {
          methodsInit = true; // first load: the first payment row starts on the first method in the owner's order
          setPayRows([{ id: 1, method: names[0], amount: "" }]);
        }
      });
    const refreshSettings = () => {
      loadSettings().catch(() => {});
      loadMethods().catch(() => {});
    };
    refreshSettings();
    const settingsTimer = isTauri() ? setInterval(refreshSettings, 20_000) : null;
    window.addEventListener("focus", refreshSettings);

    return () => {
      cancelled = true;
      stop();
      if (settingsTimer) clearInterval(settingsTimer);
      window.removeEventListener("focus", refreshSettings);
    };
  }, [restaurantId]);

  // "/" jumps to the search box (like most POS / admin tools)
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      if (e.key === "/" && !(t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Held tickets live in this browser only (per restaurant) — they are parked carts, not saved sales.
  const heldKey = `rp_pos_held_${restaurantId}`;
  useEffect(() => {
    try {
      const raw = localStorage.getItem(heldKey);
      // tickets held before cart lines had their own id get one here
      if (raw) setHeld((JSON.parse(raw) as HeldTicket[]).map((t) => ({ ...t, cart: t.cart.map((l) => ({ ...l, id: l.id ?? newLineId() })) })));
    } catch {}
    setHeldLoaded(true);
  }, [heldKey]);
  useEffect(() => {
    if (!heldLoaded) return;
    try {
      localStorage.setItem(heldKey, JSON.stringify(held));
    } catch {}
  }, [held, heldLoaded, heldKey]);

  function addToCart(p: Product) {
    setLastReceipt(null);
    setCart((prev) => {
      const name = displayName(p, settings.urdu);
      // with editable names, a line whose numbers were changed is left alone and a new line is started
      const existing = prev.find((l) => l.productId === p.id && (!settings.nameEditable || l.name === name));
      if (existing) return prev.map((l) => (l.id === existing.id ? { ...l, qty: round2(l.qty + 1) } : l));
      return [...prev, { id: newLineId(), productId: p.id, name, price: p.price, listPrice: p.price, qty: 1 }];
    });
  }
  function changeQty(lineId: string, delta: number) {
    setCart((prev) =>
      prev
        .map((l) => (l.id === lineId ? { ...l, qty: round2(l.qty + delta) } : l))
        .filter((l) => l.qty > 0)
    );
  }
  function setQty(lineId: string, qty: number) {
    setCart((prev) => prev.map((l) => (l.id === lineId ? { ...l, qty: round2(qty) } : l)).filter((l) => l.qty > 0));
  }
  /** Cashier typed the line amount (e.g. "Rs 500 worth"): quantity = amount / unit price. */
  function setAmount(lineId: string, amount: number) {
    setCart((prev) =>
      prev.map((l) => {
        if (l.id !== lineId || !(l.price > 0)) return l;
        const qty = round2(amount / l.price);
        return qty > 0 ? { ...l, qty } : l;
      })
    );
  }
  function setName(lineId: string, name: string) {
    setCart((prev) => prev.map((l) => (l.id === lineId ? { ...l, name } : l)));
  }
  /** A second line of the same item, so it can carry different numbers. */
  function duplicateLine(lineId: string) {
    setCart((prev) => prev.flatMap((l) => (l.id === lineId ? [l, { ...l, id: newLineId(), qty: 1, note: undefined }] : [l])));
  }
  function removeLine(lineId: string) {
    setCart((prev) => prev.filter((l) => l.id !== lineId));
  }
  function openNote(lineId: string) {
    setNoteFor(lineId);
    setNoteDraft(cart.find((l) => l.id === lineId)?.note ?? "");
  }
  function togglePreset(text: string) {
    setNoteDraft((d) => {
      const parts = d.split(",").map((x) => x.trim()).filter(Boolean);
      const has = parts.some((x) => x.toLowerCase() === text.toLowerCase());
      return (has ? parts.filter((x) => x.toLowerCase() !== text.toLowerCase()) : [...parts, text]).join(", ");
    });
  }
  function saveNote() {
    const text = noteDraft.trim().slice(0, 300);
    setCart((prev) => prev.map((l) => (l.id === noteFor ? { ...l, note: text || undefined } : l)));
    setNoteFor(null);
  }

  function selectOrderType(t: OrderType) {
    setOrderType(t);
    if (t !== "dine_in") setTableId("");
    if (t !== "delivery") {
      setAreaId("");
      setDeliveryCharge(0);
    } else if (!isTauri()) {
      // pick up areas added in Settings since the POS was opened
      getAreas()
        .then((a) => setAreas(a.filter((x: any) => x.is_active !== false)))
        .catch(() => {});
    }
  }
  function onAreaChange(id: string) {
    setAreaId(id);
    const area = areas.find((a) => a.id === id);
    setDeliveryCharge(area ? area.delivery_fee : 0);
  }
  function clearTicket() {
    setCart([]);
    setIsResumed(false);
  }

  async function searchCustomers(q: string) {
    setCustSearch(q);
    if (!q.trim()) {
      setCustResults([]);
      return;
    }
    try {
      setCustResults(await searchCustomersData(q));
    } catch {
      /* keep the previous results */
    }
  }
  function selectCustomer(c: Customer) {
    setSelectedCustomer(c);
    setCustName(c.name ?? "");
    setCustPhone(c.phone ?? "");
    setCustAddress(c.address ?? "");
    setCustResults([]);
    setCustSearch("");
    // a delivery order picks up the customer's saved area (and its fee)
    if (orderType === "delivery" && c.area_id && areas.some((a) => a.id === c.area_id)) onAreaChange(c.area_id);
  }
  // Detach the saved customer (the small "Clear" link next to the name) to enter someone else.
  function clearCustomer() {
    setSelectedCustomer(null);
    setCustName("");
    setCustPhone("");
    setCustAddress("");
    setCustResults([]);
    setCustSearch("");
  }
  // Editing the fields of a SELECTED customer changes that customer: the new details are saved to
  // the customer record when the sale is made (see customerUpdate below).
  function editCust(setter: (v: string) => void, v: string) {
    setter(v);
  }

  function updatePayRow(id: number, patch: Partial<PayRow>) {
    setPayRows((rows) => rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }
  function addPayRow() {
    setPayRows((rows) => {
      const unused = paymentMethods.find((m) => !rows.some((r) => r.method === m)) ?? paymentMethods[0] ?? "Cash";
      return [...rows, { id: Date.now(), method: unused, amount: "" }];
    });
  }
  function removePayRow(id: number) {
    setPayRows((rows) => (rows.length > 1 ? rows.filter((r) => r.id !== id) : rows));
  }

  const subtotal = round2(cart.reduce((s, l) => s + lineAmount(l.price, l.qty), 0));
  const delivery = orderType === "delivery" ? deliveryCharge : 0;
  const itemCount = round2(cart.reduce((s, l) => s + l.qty, 0));

  // Tax follows how the customer pays: the method carrying the most money decides cash vs card rate.
  const primaryMethod = (() => {
    const paidRows = payRows.filter((r) => Number(r.amount) > 0).sort((a, b) => Number(b.amount) - Number(a.amount));
    return (paidRows[0] ?? payRows[0])?.method ?? "Cash";
  })();
  // PRA invoicing: cards, wallets and QR payments get the digital rate, everything else (cash, cheque, bank transfer) the cash rate.
  // ("JazzCash" contains the word cash, so the old /cash/ test would have taxed wallets as cash.)
  const isCash = settings.praEnabled ? !isDigitalMethod(primaryMethod) : isCashMethod(primaryMethod);
  const taxPct = isCash ? settings.cashTaxRate : settings.cardTaxRate;
  const taxLabel = `${isCash ? "Cash" : "Card"} tax (${taxPct}%)`;
  // Discount comes off the item subtotal BEFORE tax and service charge.
  const discountRaw = settings.showDiscount ? Math.max(0, Number(discountInput) || 0) : 0;
  const discount =
    discountMode === "percent"
      ? Math.round((subtotal * Math.min(100, discountRaw)) / 100)
      : Math.min(Math.round(discountRaw), subtotal);
  const discountPercent = subtotal > 0 ? Math.round((discount / subtotal) * 10000) / 100 : 0;
  const taxable = subtotal - discount;
  const fee = 0;
  // Default dine-in service charge (Settings -> Restaurant profile), on the discounted item subtotal.
  const serviceCharge = orderType === "dine_in" ? Math.round((taxable * settings.serviceChargeRate) / 100) : 0;
  const serviceLabel = `Service charge (${settings.serviceChargeRate}%)`;
  // With PRA invoicing on, the service and delivery charges are taxable too (see lib/sales/bill.ts)
  const { tax, total } = computeBill({ subtotal, discount, serviceCharge, deliveryCharge: delivery, fee, pct: taxPct, taxExtras: settings.praEnabled });
  const paid = payRows.reduce((s, r) => s + (Number(r.amount) || 0), 0);
  const remaining = total - paid;

  // ---- held tickets ----
  function snapshot(): HeldTicket {
    return {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      orderType,
      tableId,
      areaId,
      deliveryCharge,
      cart,
      heldAt: Date.now(),
    };
  }
  function holdCurrent() {
    if (cart.length === 0) return;
    setHeld((h) => [...h, snapshot()]);
    setCart([]);
    setTableId("");
    setAreaId("");
    setDeliveryCharge(0);
    setIsResumed(false);
    setSheetOpen(false);
  }
  function resumeHeld(t: HeldTicket) {
    // never lose what's on screen: park the current cart before loading the held one
    setHeld((h) => [...h.filter((x) => x.id !== t.id), ...(cart.length ? [snapshot()] : [])]);
    setOrderType(t.orderType);
    setTableId(t.tableId);
    setAreaId(t.areaId);
    setDeliveryCharge(t.deliveryCharge);
    setCart(t.cart);
    setIsResumed(true);
    setLastReceipt(null);
  }
  function discardHeld(id: string) {
    ask({ title: "Discard held ticket?", message: "The items on this held ticket will be thrown away.", confirmLabel: "Discard", danger: true }).then((ok) => ok && setHeld((h) => h.filter((x) => x.id !== id)));
  }
  function heldName(t: HeldTicket) {
    if (t.orderType === "dine_in") {
      const tb = tables.find((x) => x.id === t.tableId);
      return tb ? `Table ${tb.number}` : "Dine in";
    }
    return TYPE_TAG[t.orderType];
  }
  function heldTotal(t: HeldTicket) {
    const sub = round2(t.cart.reduce((s, l) => s + lineAmount(l.price, l.qty), 0));
    return sub + (t.orderType === "delivery" ? t.deliveryCharge : 0); // before tax — tax depends on how it gets paid
  }

  /** /pos?resume=<held id> (Ticket Rail -> "Add items / Charge") and /pos?edit=<sale id> (Ticket Rail -> Edit). */
  useEffect(() => {
    if (urlHandled.current || !heldLoaded) return;
    urlHandled.current = true;
    const sp = new URLSearchParams(window.location.search);
    const resume = sp.get("resume");
    const edit = sp.get("edit");
    if (!resume && !edit) return;
    window.history.replaceState(null, "", window.location.pathname); // a refresh must not load it twice
    if (resume) {
      const t = held.find((x) => x.id === resume);
      if (t) resumeHeld(t);
      else setError("That held ticket is no longer on this device.");
    } else if (edit) {
      loadSaleForEdit(edit);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heldLoaded]);

  async function loadSaleForEdit(id: string) {
    setEditLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/sales?id=${encodeURIComponent(id)}`);
      const d = await res.json().catch(() => ({}));
      const sale = d.sales?.[0];
      if (!res.ok || !sale) {
        setError(d.error || "Couldn't load that order for editing.");
        return;
      }
      if (sale.status === "cancelled") {
        setError("A cancelled order can't be edited.");
        return;
      }
      const notes = (Array.isArray(sale.item_notes) ? sale.item_notes : []) as { productId: string; note: string }[];
      setCart(
        (sale.sale_items ?? []).map((i: { product_id: string; name: string; unit_price: number; quantity: number }, _n: number, all: { product_id: string }[]) => ({
          id: newLineId(),
          productId: i.product_id,
          name: i.name,
          price: Number(i.unit_price),
          qty: Number(i.quantity),
          agreed: true,
          note: noteForItem(notes, i, all) || undefined,
        }))
      );
      setOrderType(sale.order_type);
      setTableId(sale.table_id ?? "");
      setAreaId(sale.area_id ?? "");
      setDeliveryCharge(Number(sale.delivery_charge) || 0);
      setOrderNote(sale.order_note ?? "");
      setDiscountMode("amount");
      setDiscountInput(Number(sale.discount_amount) > 0 ? String(Number(sale.discount_amount)) : "");
      setEditSale({ id: sale.id, label: String(sale.display_id ?? sale.order_no), kitchen: sale.kitchen_status });
      setIsResumed(false);
      setLastReceipt(null);
      setSheetOpen(true); // on a phone the order panel is a sheet: show it
    } catch {
      setError("Couldn't reach the server to load that order.");
    } finally {
      setEditLoading(false);
    }
  }

  function leaveEdit() {
    if (isRail) {
      // Orders-rail layout: stay on the POS, clear the edit and refresh the active orders column
      setEditSale(null);
      setCart([]);
      setOrderNote("");
      setDiscountInput("");
      setDiscountMode("amount");
      setTableId("");
      setAreaId("");
      setDeliveryCharge(0);
      setIsResumed(false);
      setError("");
      setSubmitting(false);
      setSheetOpen(false);
      active.reload();
      return;
    }
    window.location.href = "/ticket-rail";
  }

  /** Orders-rail layout: cancel the order being edited, then clear the panel and drop it from the Active orders column. */
  async function confirmCancelOrder(note: string) {
    if (!editSale) return;
    const id = editSale.id;
    setCancelBusy(true);
    setCancelError("");
    try {
      const res = await fetch("/api/sales/cancel", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ saleId: id, note }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        if (d.code === "note_required") {
          setEditSale((cur) => (cur ? { ...cur, kitchen: "Completed" } : cur)); // now Completed: the popup asks for a reason
          setCancelError("This order is Completed, so a reason is required to cancel it. Add one below.");
        } else {
          setCancelError(d.error || "Couldn't cancel the order");
        }
        return;
      }
      setCancelOpen(false);
      active.removeLocal(id);
      leaveEdit(); // clears the edit and refreshes the column
    } catch {
      setCancelError("Couldn't reach the server - the order was not cancelled.");
    } finally {
      setCancelBusy(false);
    }
  }

  async function saveEdit() {
    if (!editSale) return;
    if (cart.length === 0) return setError("An order needs at least one item.");
    if (orderType === "dine_in" && !tableId) return setError("Select a table first");
    if (orderType === "delivery" && !areaId) return setError("Select a delivery area first");
    setSubmitting(true);
    setError("");
    try {
      const res = await fetch("/api/sales/edit", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          saleId: editSale.id,
          items: cart.map((l) => ({ productId: l.productId, name: l.name, price: l.price, qty: l.qty, listPrice: l.listPrice })),
          deliveryCharge: delivery,
          pos: {
            orderType,
            tableId: tableId || null,
            areaId: areaId || null,
            serviceCharge,
            discount,
            orderNote: orderNote.trim(),
            itemNotes: cart.filter((l) => l.note).map((l) => ({ productId: l.productId, name: l.name, note: l.note })),
          },
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(d.error || "Couldn't save the changes.");
        if (d.code === "price_changed" || d.code === "item_removed") pullAndCache("products", restaurantId);
        setSubmitting(false);
        return;
      }
      leaveEdit(); // back to the Ticket Rail, which now shows the updated order
    } catch {
      setError("Couldn't reach the server - your changes were not saved.");
      setSubmitting(false);
    }
  }

  async function completeSale(action: SaveAction, alsoInvoice = false) {
    if (orderType === "dine_in" && !tableId) {
      setError("Select a table first");
      return;
    }
    if (orderType === "delivery" && !areaId) {
      setError("Select a delivery area first");
      return;
    }
    if (payRows.some((r) => r.amount !== "" && (Number.isNaN(Number(r.amount)) || Number(r.amount) < 0))) {
      setError("Enter valid payment amounts");
      return;
    }
    let payments = payRows.map((r) => ({ method: r.method, amount: Number(r.amount) || 0 })).filter((x) => x.amount > 0);
    // Quick sale: no amount typed means "paid in full" by the chosen method, unless Unpaid is picked
    if (isQuick && !quickUnpaid && payRows.every((r) => r.amount === "") && total > 0) payments = [{ method: primaryMethod, amount: total }];
    setQuickPrinting(alsoInvoice);
    const tb = tables.find((x) => x.id === tableId);
    const snap: SaleSnapshot = {
      restaurantName,
      address: profile.address,
      phone: profile.phone,
      header: settings.receiptHeader,
      footer: settings.receiptFooter,
      paper: settings.paper,
      cashier: cashierName,
      orderTypeLabel: orderType === "dine_in" ? (tb ? `Dine in - Table ${tb.number}` : "Dine in") : TYPE_TAG[orderType],
      customerName: custName.trim(),
      customerPhone: custPhone.trim(),
      items: cart.map((l) => ({ name: l.name, price: l.price, qty: l.qty, note: l.note })),
      orderNote: orderNote.trim(),
      deliveryAddress: orderType === "delivery" ? custAddress.trim() : "",
      deliveryArea: orderType === "delivery" ? areas.find((a) => a.id === areaId)?.name ?? "" : "",
      discount,
      subtotal,
      delivery,
      taxLabel,
      tax,
      fee,
      serviceCharge,
      serviceLabel,
      total,
      payments,
      template: settings.receiptTemplate,
      kitchenPerItem: settings.kitchenPerItem,
    };
    setSubmitting(true);
    setPendingAction(action);
    setError("");
    const paidNow = payments.reduce((sum, x) => sum + x.amount, 0);
    // An existing customer whose name / phone / address / area was edited here is updated in the database.
    const areaForCustomer = orderType === "delivery" && areaId ? areaId : undefined;
    const customerUpdate =
      selectedCustomer &&
      (custName.trim() !== (selectedCustomer.name ?? "") ||
        custPhone.trim() !== (selectedCustomer.phone ?? "") ||
        custAddress.trim() !== (selectedCustomer.address ?? "") ||
        (areaForCustomer !== undefined && areaForCustomer !== (selectedCustomer.area_id ?? undefined)))
        ? { name: custName.trim(), phone: custPhone.trim(), address: custAddress.trim(), areaId: areaForCustomer }
        : undefined;
    const result = await submitSale(
      {
        clientSaleId: saleIdRef.current,
        orderType,
        items: cart.map((l) => ({ productId: l.productId, name: l.name, price: l.price, qty: l.qty, ...(isTauri() ? {} : { listPrice: l.listPrice }) })),
        payments,
        tableId: tableId || null,
        areaId: areaId || null,
        deliveryCharge: delivery,
        taxMethod: primaryMethod, // server picks the cash/card rate from this (same rule as the popup)
        customerId: selectedCustomer?.id || null,
        customerName: selectedCustomer ? undefined : custName.trim() || undefined,
        customerPhone: selectedCustomer ? undefined : custPhone.trim() || undefined,
        customerAddress: custAddress.trim() || undefined,
        serviceCharge,
        customerUpdate,
        discount,
        discountPercent,
        orderNote: orderNote.trim() || undefined,
        itemNotes: cart.filter((l) => l.note).map((l) => ({ productId: l.productId, name: l.name, note: l.note })),
      },
      total,
      paidNow
    );
    if (!result.ok) {
      setSubmitting(false);
      setPendingAction(null);
      setError(result.error || "Checkout failed");
      // the server's menu is newer than this screen's: fetch it now, so the order updates
      if (result.code === "price_changed" || result.code === "item_removed") pullAndCache("products", restaurantId);
      return;
    }
    markOwnOrder(result.orderNo); // this device placed it: no new-order alert for it
    saleIdRef.current = crypto.randomUUID(); // next sale gets a fresh id; a failed attempt above keeps its id so a retry can't double-post
    const data = { orderNo: result.orderNo ?? "", total: result.total ?? total, balance: result.balance ?? 0, offline: !!result.offline };
    // PRA: the invoice number comes back with the sale (online till). A desktop till gets it after its sale uploads.
    if (settings.praEnabled) snap.pra = { invoiceNo: result.praInvoiceNo ?? null, environment: settings.praEnvironment };
    const praNote = !settings.praEnabled
      ? ""
      : result.praInvoiceNo
        ? `PRA invoice ${result.praInvoiceNo}${settings.praEnvironment === "sandbox" ? " (sandbox test)" : ""}`
        : result.offline
          ? "PRA invoice number comes after this sale uploads"
          : result.praStatus === "failed"
            ? `PRA invoice not received yet: ${result.praError ?? "will be retried"}`
            : balanceDueNote(result.balance);

    // The sale is saved at this point. Close the checkout straight away; printing happens after, and
    // a printer problem must never undo or block the sale.
    setPrintNote("");
    setSubmitting(false);
    setPendingAction(null);
    setLastReceipt({ orderNo: data.orderNo, total: data.total, balance: data.balance ?? 0, offline: data.offline, pra: praNote });
    setCart([]);
    setIsResumed(false);
    setCheckoutOpen(false);
    setSheetOpen(false);
    if (isRail) active.reload();
    setQuickUnpaid(false);
    setOrderNote("");
    setDiscountInput("");
    setDiscountMode("amount");
    clearCustomer(); // next sale starts with no customer selected
    setPayRows([{ id: 1, method: paymentMethods[0] ?? "Cash", amount: "" }]);

    const failed: string[] = [];
    for (const job of action === "save" ? [] : alsoInvoice ? [action, "invoice" as const] : [action]) {
      try {
        await printSale(job, snap, data.orderNo);
      } catch (e) {
        failed.push(`${job === "kitchen" ? "kitchen slip" : "invoice"} didn't print: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (failed.length) setPrintNote(`Sale saved, but the ${failed.join("; ")}`);
  }

  const enterRef = useRef<() => boolean>(() => false);
  enterRef.current = () => {
    if (!isQuick || !settings.showKitchenPrint || cart.length === 0 || submitting || editSale || noteFor || cancelOpen) return false;
    completeSale("kitchen");
    return true;
  };
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Enter" || e.repeat || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      const t = e.target as HTMLElement | null;
      const tag = t?.tagName ?? "";
      // from the menu and the quantity / amount boxes; search, customer fields and other buttons keep their own Enter
      const ok = tag === "INPUT" ? !!t?.closest("[data-quick-lines]") : tag === "BUTTON" ? !!t?.closest("[data-pos-card]") : !["TEXTAREA", "SELECT", "SUMMARY", "A"].includes(tag);
      if (ok && enterRef.current()) e.preventDefault();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const ORDER_TYPES: { id: OrderType; label: string; icon: string }[] = [
    { id: "dine_in", label: "Dine In", icon: "🍽" },
    { id: "takeaway", label: "Takeaway", icon: "🥡" },
    { id: "delivery", label: "Delivery", icon: "🛵" },
  ];

  const available = useMemo(() => (products ?? []).filter((p) => p.is_available !== false), [products]);
  const categories = useMemo(() => {
    // Same order as Menu -> Menu categories (falls back to A-Z for a category without an order yet).
    const order = new Map<string, number>();
    for (const p of available) {
      const n = categoryOf(p);
      order.set(n, Math.min(order.get(n) ?? Number.MAX_SAFE_INTEGER, categoryOrderOf(p)));
    }
    const names = Array.from(order.keys());
    names.sort((a, b) =>
      a === "Other" ? 1 : b === "Other" ? -1 : (order.get(a)! - order.get(b)!) || a.localeCompare(b)
    );
    return names;
  }, [available]);
  // the chosen category can disappear with a menu change
  useEffect(() => {
    if (category !== "All" && products?.length && !categories.includes(category)) setCategory("All");
  }, [categories, category, products]);

  // Keep the open order in step with the menu (web only; the desktop app sells from its own database).
  const menuCheck = useMemo(
    () => (!isTauri() && settingsLoaded && products?.length ? reconcileCart(cart, products, { priceEditable: settings.priceEditable }) : null),
    [cart, products, settings.priceEditable, settingsLoaded]
  );
  useEffect(() => {
    if (!menuCheck || menuCheck.cart === cart) return;
    setCart(menuCheck.cart);
    if (menuCheck.changes.length) setMenuChanges((c) => [...new Set([...c, ...menuCheck.changes])]);
  }, [menuCheck, cart]);
  useEffect(() => {
    if (cart.length === 0) setMenuChanges([]);
  }, [cart.length]);
  const menuNotices = [
    ...menuChanges,
    ...(menuCheck?.removed ?? []).map((n) => `${n} was removed from the menu: take it off this order`),
    ...(menuCheck?.unavailable ?? []).map((n) => `${n} is now marked unavailable`),
  ];
  const catColors = useMemo(() => {
    const m = new Map<string, string | null>();
    for (const p of available) {
      const n = categoryOf(p);
      const c = categoryColorOf(p);
      if (!m.has(n) || (c && !m.get(n))) m.set(n, c);
    }
    return m;
  }, [available]);
  // English category name -> Urdu name (only categories that have one). The English name stays the key for filtering.
  const catUrdu = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of available) {
      const u = categoryUrduOf(p);
      if (u && !m.has(categoryOf(p))) m.set(categoryOf(p), u);
    }
    return m;
  }, [available]);
  const activeColor = category === "All" ? null : catColors.get(category) ?? null; // background tint for the whole grid
  const q = search.trim().toLowerCase();
  // Same arrangement as Menu -> Menu products: category order first, then the item order set there (A-Z for ties).
  const visible = available
    .filter(
      (p) =>
        (category === "All" || categoryOf(p) === category) &&
        (!q || p.name.toLowerCase().includes(q) || (p.name_ur ?? "").toLowerCase().includes(q))
    )
    .sort(
      (a, b) =>
        categoryOrderOf(a) - categoryOrderOf(b) ||
        (Number(a.sort_order ?? Number.MAX_SAFE_INTEGER) - Number(b.sort_order ?? Number.MAX_SAFE_INTEGER)) ||
        a.name.localeCompare(b.name)
    );
  const qtyInCart = (id: string) => round2(cart.reduce((s, l) => (l.productId === id ? s + l.qty : s), 0));


  // Tables that already have a live order (rail layout's table strip)
  const occupiedTables: Record<string, import("./use-active-orders").ActiveOrder> = {};
  for (const o of active.orders) {
    if (o.order_type !== "dine_in") continue;
    const tid = o.table_id ?? tables.find((x) => x.number === o.tables?.number)?.id;
    if (tid && !occupiedTables[tid]) occupiedTables[tid] = o;
  }
  /** Active orders column -> customer invoice for an order that is already saved. Returns an error message on failure. */
  async function printActiveInvoice(s: ActiveOrder): Promise<string | null> {
    const notes = s.item_notes ?? [];
    const isDelivery = s.order_type === "delivery";
    const snap: SaleSnapshot = {
      restaurantName,
      address: profile.address,
      phone: profile.phone,
      header: settings.receiptHeader,
      footer: settings.receiptFooter,
      paper: settings.paper,
      cashier: s.employees?.name ?? "",
      orderTypeLabel: TYPE_TAG[s.order_type] + (s.tables?.number ? ` - Table ${s.tables.number}` : ""),
      customerName: s.customers?.name ?? "",
      customerPhone: s.customers?.phone ?? "",
      items: s.sale_items.map((i) => ({
        name: i.name,
        qty: i.quantity,
        price: i.unit_price,
        note: noteForItem(notes, i, s.sale_items),
      })),
      orderNote: s.order_note ?? "",
      deliveryAddress: isDelivery ? s.customers?.address ?? "" : "",
      deliveryArea: isDelivery && s.area_id ? areas.find((a) => a.id === s.area_id)?.name ?? "" : "",
      discount: Number(s.discount_amount) || 0,
      subtotal: Number(s.subtotal) || 0,
      delivery: Number(s.delivery_charge) || 0,
      taxLabel: "Tax",
      tax: Number(s.tax) || 0,
      fee: 0,
      serviceCharge: Number(s.service_charge) || 0,
      serviceLabel: "Service charge",
      total: Number(s.total) || 0,
      payments: (s.sale_payments ?? []).map((p) => ({ method: p.method, amount: Number(p.amount) || 0 })),
      template: settings.receiptTemplate,
      pra: settings.praEnabled ? { invoiceNo: s.pra_invoice_no ?? null, environment: s.pra_invoice_no ? s.pra_environment ?? settings.praEnvironment : settings.praEnvironment } : null,
    };
    try {
      await printSale("invoice", snap, s.display_id ?? s.order_no);
      return null;
    } catch (e) {
      return `Invoice for #${s.display_id ?? s.order_no} didn't print: ${e instanceof Error ? e.message : String(e)}`;
    }
  }
  const customerSection = (
    <div className="space-y-4 min-w-0">
                  <div>
                    <label className={LABEL}>Customer</label>
                    <div className="relative mt-2">
                      <input
                        value={custSearch}
                        onChange={(e) => searchCustomers(e.target.value)}
                        placeholder="Search by name or phone…"
                        className={FIELD}
                      />
                      {custResults.length > 0 && (
                        <div className="absolute inset-x-0 top-full z-10 mt-1 max-h-40 overflow-y-auto rounded-lg border border-line bg-surface shadow-xl">
                          {custResults.map((c) => (
                            <button
                              key={c.id}
                              onClick={() => selectCustomer(c)}
                              className="w-full text-left px-3 py-2 text-sm hover:bg-hover border-b border-line last:border-b-0"
                            >
                              {c.name} <span className="text-ink-faint">· {c.phone}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    {selectedCustomer && (
                      <p className="mt-2 flex items-center justify-between text-xs text-ink-mid">
                        <span>
                          Saved customer: <span className="font-semibold text-ink-strong">{selectedCustomer.name}</span>. Changes you make below are saved to
                          their record.
                        </span>
                        <button type="button" onClick={clearCustomer} className="ml-3 shrink-0 underline hover:text-ink-strong">
                          Clear
                        </button>
                      </p>
                    )}

                    <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 [&>div]:min-w-0">
                      <div>
                        <label className={LABEL}>Name</label>
                        <input
                          value={custName}
                          onChange={(e) => editCust(setCustName, e.target.value)}
                          placeholder="Walk-in"
                          className={`${FIELD} mt-1.5`}
                        />
                      </div>
                      <div>
                        <label className={LABEL}>Phone (unique)</label>
                        <input
                          value={custPhone}
                          onChange={(e) => editCust(setCustPhone, e.target.value)}
                          inputMode="tel"
                          placeholder="03xx-xxxxxxx"
                          className={`${FIELD} mt-1.5`}
                        />
                      </div>
                      <div>
                        <label className={LABEL}>Address</label>
                        <input
                          value={custAddress}
                          onChange={(e) => setCustAddress(e.target.value)}
                          placeholder="House / street"
                          className={`${FIELD} mt-1.5`}
                        />
                      </div>
                      <div>
                        <label className={LABEL}>Delivery area</label>
                        {orderType !== "delivery" ? (
                          <div className={`${FIELD} mt-1.5 flex items-center text-ink-mid`} title="Only for delivery orders">
                            —
                          </div>
                        ) : (
                          <SelectField value={areaId} onChange={(e) => onAreaChange(e.target.value)} className="mt-1.5">
                            <option value="">Select delivery area…</option>
                            {areas.map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.name} — Rs {a.delivery_fee}
                              </option>
                            ))}
                          </SelectField>
                        )}
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className={LABEL}>Order instructions</label>
                    <textarea
                      value={orderNote}
                      onChange={(e) => setOrderNote(e.target.value)}
                      rows={3}
                      maxLength={500}
                      placeholder="Anything the kitchen or rider should know about this order…"
                      className={`${FIELD} mt-1.5 resize-none`}
                    />
                  </div>
                </div>
  );
  const paymentSection = (
    <div className="space-y-4 min-w-0">
                  <div className="rounded-xl border border-line bg-raised/40 p-4 space-y-2 text-sm">
                    <div className="flex justify-between text-ink-mid">
                      <span>Subtotal</span>
                      <span>Rs {fmt(subtotal)}</span>
                    </div>
                    {discount > 0 && (
                      <div className="flex justify-between text-basil-400">
                        <span>Discount{discountMode === "percent" ? ` (${discountRaw}%)` : ""}</span>
                        <span>- Rs {fmt(discount)}</span>
                      </div>
                    )}
                    {delivery > 0 && (
                      <div className="flex justify-between text-ink-mid">
                        <span>Delivery</span>
                        <span>Rs {fmt(delivery)}</span>
                      </div>
                    )}
                    {serviceCharge > 0 && (
                      <div className="flex justify-between text-ink-mid">
                        <span>{serviceLabel}</span>
                        <span>Rs {fmt(serviceCharge)}</span>
                      </div>
                    )}
                    <div className="flex justify-between text-ink-mid">
                      <span>{taxLabel}</span>
                      <span>Rs {fmt(tax)}</span>
                    </div>
                    {fee > 0 && (
                      <div className="flex justify-between text-ink-mid">
                        <span>Fee</span>
                        <span>Rs {fmt(fee)}</span>
                      </div>
                    )}
                    <div className="flex items-baseline justify-between border-t border-dashed border-line pt-2.5">
                      <span className="font-mono text-base font-bold">Total due</span>
                      <span className="font-mono text-xl font-bold">Rs {fmt(total)}</span>
                    </div>
                  </div>

                  {settings.showDiscount && (
                    <div>
                      <label className={LABEL}>Discount</label>
                      <div className="mt-1.5 flex items-center gap-2">
                        <div className="inline-flex shrink-0 overflow-hidden rounded-lg border border-line text-xs font-bold">
                          {(["amount", "percent"] as const).map((m) => (
                            <button
                              key={m}
                              type="button"
                              onClick={() => setDiscountMode(m)}
                              className={`px-3 py-2.5 ${discountMode === m ? "bg-chili-500 text-white" : "bg-raised text-ink-mid hover:bg-hover"}`}
                            >
                              {m === "amount" ? "Rs" : "%"}
                            </button>
                          ))}
                        </div>
                        <input
                          type="number"
                          inputMode="decimal"
                          min={0}
                          value={discountInput}
                          placeholder="0"
                          onChange={(e) => setDiscountInput(e.target.value)}
                          className={`${FIELD_BASE} flex-1`}
                        />
                        {discountInput && (
                          <button
                            type="button"
                            onClick={() => setDiscountInput("")}
                            aria-label="Remove discount"
                            className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-ink-faint hover:text-crimson-400"
                          >
                            <X size={15} />
                          </button>
                        )}
                      </div>
                      {discount > 0 && (
                        <p className="mt-1.5 text-xs text-ink-faint">
                          Takes Rs {fmt(discount)} ({discountPercent}%) off the items, before tax.
                        </p>
                      )}
                    </div>
                  )}

                  {!editSale && (
                  <div>
                    <label className={LABEL}>Payment</label>
                    <div className="mt-2 space-y-2">
                      {payRows.map((r) => (
                        <div key={r.id} className="flex items-center gap-2">
                          <SelectField
                            value={r.method}
                            onChange={(e) => updatePayRow(r.id, { method: e.target.value })}
                            className="flex-1"
                          >
                            {paymentMethods.map((m) => (
                              <option key={m}>{m}</option>
                            ))}
                          </SelectField>
                          <input
                            type="number"
                            inputMode="decimal"
                            min={0}
                            value={r.amount}
                            placeholder="0"
                            onChange={(e) => updatePayRow(r.id, { amount: e.target.value })}
                            className={`${FIELD_BASE} w-28 shrink-0`}
                          />
                          {payRows.length > 1 && (
                            <button
                              onClick={() => removePayRow(r.id)}
                              aria-label="Remove payment method"
                              className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-ink-faint hover:text-crimson-400"
                            >
                              <X size={15} />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                    <div className="mt-2.5 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={addPayRow}
                        className="rounded-lg border border-line bg-raised hover:bg-hover px-3 py-2 text-xs font-bold"
                      >
                        + Add payment method
                      </button>
                      {remaining > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            const last = payRows[payRows.length - 1];
                            updatePayRow(last.id, { amount: String((Number(last.amount) || 0) + remaining) });
                          }}
                          className="rounded-lg px-2 py-2 text-xs font-semibold text-basil-400 hover:underline"
                        >
                          Fill remaining
                        </button>
                      )}
                    </div>
                    <div className="mt-3 flex items-center justify-between rounded-lg bg-raised/60 px-3 py-2.5 text-sm font-semibold">
                      <span className="text-ink-mid">Received Rs {fmt(paid)}</span>
                      {remaining > 0 ? (
                        <span className="text-crimson-400">Remaining Rs {fmt(remaining)}</span>
                      ) : remaining < 0 ? (
                        <span className="text-basil-400">Return Rs {fmt(-remaining)}</span>
                      ) : (
                        <span className="text-basil-400">Paid in full</span>
                      )}
                    </div>
                    {remaining > 0 && paid > 0 && (
                      <p className="mt-1.5 text-xs text-turmeric-400">The rest is left as an unpaid balance (see Unpaid Orders).</p>
                    )}
                  </div>
                  )}
                </div>
  );
  const lineNote = (l: CartLine) =>
    l.note ? (
      <div className="mt-0.5 text-[11px] italic leading-snug text-turmeric-400">{l.note}</div>
    ) : (
      <div className="mt-0.5 text-[11px] text-ink-faint/70">+ add note</div>
    );
  const lineEach = (l: CartLine) => !settings.priceEditable && <div className="font-mono text-[11px] text-ink-faint">Rs {fmt(l.price)} each</div>;
  const lineControls = (l: CartLine) => (
    <>
      <div className="flex items-center gap-1.5">
        <button
          onClick={() => changeQty(l.id, -1)}
          aria-label={`Decrease ${l.name}`}
          className="grid place-items-center w-7 h-7 rounded-md border border-line bg-raised hover:bg-hover"
        >
          <Minus size={12} />
        </button>
        {settings.qtyEditable ? (
          <QtyInput value={l.qty} onChange={(n) => setQty(l.id, n)} label={l.name} />
        ) : (
          <span className="w-12 text-center text-sm font-semibold">{l.qty}</span>
        )}
        <button
          onClick={() => changeQty(l.id, 1)}
          aria-label={`Increase ${l.name}`}
          className="grid place-items-center w-7 h-7 rounded-md border border-line bg-raised hover:bg-hover"
        >
          <Plus size={12} />
        </button>
      </div>
      {/* typing an amount works out the quantity from the unit price */}
      {settings.priceEditable ? (
        <MoneyInput value={lineAmount(l.price, l.qty)} onChange={(n) => setAmount(l.id, n)} label={`Amount of ${l.name}`} className="w-[76px] px-1.5 text-right" />
      ) : (
        <div className="w-[68px] text-right font-mono text-sm font-semibold">Rs {fmt(lineAmount(l.price, l.qty))}</div>
      )}
    </>
  );
  const renderCartLine = (l: CartLine) =>
    settings.nameEditable && hasEditableNumbers(l.name) ? (
      // the name has number boxes, so it gets a row of its own above the quantity and amount
      <div key={l.id} className="border-b border-line-soft py-3 last:border-b-0">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <NameEditor name={l.name} onChange={(name) => setName(l.id, name)} />
          </div>
          <button type="button" onClick={() => duplicateLine(l.id)} aria-label={`Add another ${l.name}`} title="Add another with different numbers" className="p-1.5 text-ink-faint hover:text-ink-strong">
            <Copy size={14} />
          </button>
          <button type="button" onClick={() => removeLine(l.id)} aria-label={`Remove ${l.name}`} title="Remove" className="p-1.5 text-ink-faint hover:text-crimson-400">
            <Trash2 size={14} />
          </button>
        </div>
        <div className="mt-1 flex items-center justify-between gap-2">
          <button type="button" onClick={() => openNote(l.id)} className="min-w-0 flex-1 text-left" title="Tap to add a note">
            {lineEach(l)}
            {lineNote(l)}
          </button>
          {lineControls(l)}
        </div>
      </div>
    ) : (
      <div key={l.id} className="flex items-center gap-2 border-b border-line-soft py-3 last:border-b-0">
        <div className="min-w-0 flex-1">
          <button type="button" onClick={() => openNote(l.id)} className="block w-full text-left" title="Tap to add a note">
            <div className="text-sm font-semibold leading-snug">{l.name}</div>
            {lineEach(l)}
            {lineNote(l)}
          </button>
        </div>
        {lineControls(l)}
      </div>
    );
  const railEditPanel = editLoading ? <p className="mb-3 rounded-lg border border-line bg-raised px-3 py-2 text-xs text-ink-mid">Loading order…</p> : null;
  const railCartLines = (
      cart.length === 0 ? (
            <p className="py-4 text-sm text-ink-faint">Tap a product to start an order.</p>
          ) : (
            cart.map((l) => renderCartLine(l))
          )
    );
  const railAside = (
    <aside
      className={`flex flex-col border border-line bg-surface transition-[transform,visibility] duration-300
        fixed inset-x-0 bottom-0 z-40 max-h-[88dvh] rounded-t-2xl shadow-2xl
        md:relative md:z-auto md:m-0 md:max-h-none md:w-[var(--side-w)] md:shrink-0 md:translate-y-0 md:rounded-none md:border-y-0 md:border-r-0 md:shadow-none md:visible
        ${sheetOpen ? "translate-y-0 max-md:visible" : "translate-y-full max-md:invisible max-md:[transition-delay:0s,.3s]"}`}
      style={{ ["--side-w" as string]: `${sideWidth}px` }}
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Drag to resize the order panel"
        title="Drag to resize (double-click to reset)"
        className={`absolute inset-y-0 -left-1.5 z-10 hidden w-3 cursor-col-resize touch-none md:block ${resizing ? "bg-chili-500/30" : "hover:bg-chili-500/20"}`}
        onDoubleClick={() => {
          setSideWidth(370);
          localStorage.setItem("rp_pos_side_w", "370");
        }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          setResizing(true);
        }}
        onPointerMove={(e) => {
          if (resizing) setSideWidth(clampSide(window.innerWidth - e.clientX));
        }}
        onPointerUp={(e) => {
          e.currentTarget.releasePointerCapture(e.pointerId);
          setResizing(false);
          localStorage.setItem("rp_pos_side_w", String(clampSide(window.innerWidth - e.clientX)));
        }}
      >
        <span className="pointer-events-none absolute left-1/2 top-1/2 h-10 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-line" />
      </div>

      <div className="rp-scroll flex-1 min-h-0 overflow-y-auto p-4 sm:p-5">
        <div className="mb-3 flex items-center gap-2">
          <div className="grid flex-1 grid-cols-3 gap-2">
            {ORDER_TYPES.map((t) => (
              <button
                key={t.id}
                onClick={() => selectOrderType(t.id)}
                className={`flex flex-col items-center justify-center gap-0.5 rounded-xl border py-2.5 text-xs font-semibold transition-colors ${
                  orderType === t.id
                    ? "bg-chili-500/15 border-chili-500 text-chili-400"
                    : "bg-raised border-line text-ink-mid hover:border-chili-500/60"
                }`}
              >
                <span className="text-base leading-none">{t.icon}</span>
                {t.label}
              </button>
            ))}
          </div>
          <button
            onClick={() => setSheetOpen(false)}
            aria-label="Close order"
            className="md:hidden grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-raised text-ink-mid"
          >
            <X size={16} />
          </button>
        </div>

        {railEditPanel}

        <details
          key={orderType === "delivery" ? "d" : "n"}
          open={orderType === "delivery"}
          className="mb-3 rounded-xl border border-line bg-raised/30 p-3"
        >
          <summary className="cursor-pointer text-sm font-semibold">
            Customer{" "}
            <span className="font-normal text-ink-faint">
              {selectedCustomer
                ? `· ${selectedCustomer.name}`
                : custName.trim() || custPhone.trim()
                  ? `· ${custName.trim() || custPhone.trim()}`
                  : orderType === "delivery"
                    ? "· address and area needed"
                    : "(optional)"}
            </span>
          </summary>
          <div className="mt-3">{customerSection}</div>
        </details>

        <div className="mb-4">
          {railCartLines}
        </div>

        {paymentSection}
      </div>

      <div className="shrink-0 border-t border-line p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {error && <p className="mb-2 text-xs text-crimson-400">{error}</p>}
        {editSale ? (
          <div className="flex gap-2">
            <button
              onClick={leaveEdit}
              disabled={submitting}
              className="rounded-xl border border-line bg-raised hover:bg-hover px-3 py-3 text-sm font-semibold disabled:opacity-40"
            >
              Close
            </button>
            {canCancel && (
              <button
                onClick={() => {
                  setCancelError("");
                  setCancelOpen(true);
                }}
                disabled={submitting}
                className="rounded-xl border border-crimson-500/60 bg-crimson-500/10 px-3 py-3 text-sm font-semibold text-crimson-400 hover:bg-crimson-500/20 disabled:opacity-40"
              >
                Cancel order
              </button>
            )}
            <button
              onClick={saveEdit}
              disabled={cart.length === 0 || submitting}
              className="flex-1 rounded-xl bg-basil-500 hover:bg-basil-600 disabled:opacity-40 text-white font-semibold py-3"
            >
              {submitting ? "Saving…" : "Save changes"}
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <button
              onClick={clearTicket}
              disabled={cart.length === 0 || submitting}
              className="rounded-xl border border-line bg-raised hover:bg-hover px-3 py-3 text-sm font-semibold disabled:opacity-40"
            >
              Clear
            </button>
            {settings.showKitchenPrint && (
              <button
                onClick={() => completeSale("kitchen")}
                disabled={cart.length === 0 || submitting}
                className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-raised hover:bg-hover px-3 py-3 text-sm font-bold disabled:opacity-40"
              >
                {pendingAction === "kitchen" ? <Spinner size={14} /> : <span aria-hidden>🧑‍🍳</span>}
                Kitchen
              </button>
            )}
            {settings.showPrintInvoice && (
              <button
                onClick={() => completeSale("invoice")}
                disabled={cart.length === 0 || submitting}
                className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-raised hover:bg-hover px-3 py-3 text-sm font-bold disabled:opacity-40"
              >
                {pendingAction === "invoice" ? <Spinner size={14} /> : <span aria-hidden>🧾</span>}
                Invoice
              </button>
            )}
            <button
              onClick={() => completeSale("save")}
              disabled={cart.length === 0 || submitting}
              className="inline-flex min-w-[8rem] flex-1 items-center justify-center gap-1.5 rounded-xl bg-basil-500 hover:bg-basil-600 py-3 text-sm font-bold text-white disabled:opacity-40"
            >
              {pendingAction === "save" && <Spinner size={14} />}
              Charge &amp; save
            </button>
          </div>
        )}
      </div>
      <LoadingOverlay show={submitting} />
    </aside>
  );

  return (
    <main
      className={`${
        withShell && !shell?.topHidden ? "h-[calc(100dvh-4rem)]" : "h-[100dvh]"
      } bg-canvas text-ink-strong flex flex-col md:flex-row overflow-hidden`}
    >
      <style>{POS_CSS}</style>
      {/* ================= LEFT: active orders (rail layout, md and up) ================= */}
      {isRail && (
        <div className="relative hidden h-full shrink-0 md:flex" style={{ width: railWidth }}>
          <ActiveOrdersRail orders={active.orders} loaded={active.loaded} error={active.error} onOpen={loadSaleForEdit} onDone={active.markDone} onPrintInvoice={settings.showPrintInvoice ? printActiveInvoice : undefined} />
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Drag to resize the active orders column"
            title="Drag to resize (double-click to reset)"
            className={`absolute inset-y-0 -right-1.5 z-10 w-3 cursor-col-resize touch-none ${railResizing ? "bg-chili-500/30" : "hover:bg-chili-500/20"}`}
            onDoubleClick={() => {
              setRailWidth(320);
              localStorage.setItem("rp_pos_rail_w", "320");
            }}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              setRailResizing(true);
            }}
            onPointerMove={(e) => {
              if (railResizing) setRailWidth(clampRail(e.clientX - (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect().left));
            }}
            onPointerUp={(e) => {
              e.currentTarget.releasePointerCapture(e.pointerId);
              setRailResizing(false);
              localStorage.setItem("rp_pos_rail_w", String(clampRail(e.clientX - (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect().left)));
            }}
          >
            <span className="pointer-events-none absolute left-1/2 top-1/2 h-10 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-line" />
          </div>
        </div>
      )}
      {/* ================= LEFT: menu ================= */}
      <div className="rp-scroll flex-1 min-w-0 min-h-0 overflow-y-auto p-3 sm:p-5 pb-24 md:pb-5">
        {/* top bar (standalone/desktop-app mode only — inside the shell the header provides this) */}
        {!withShell && (
        <div className="flex items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-3 min-w-0">
            {isTauri() ? (
              // The desktop app has no dashboard (it is not part of the offline bundle), so this
              // button signs the cashier out and returns to the PIN screen instead.
              <button
                type="button"
                aria-label="Switch cashier"
                title="Clock out & switch cashier"
                onClick={() => setClockOutOpen(true)}
                className="shrink-0 grid place-items-center w-9 h-9 rounded-lg border border-line bg-surface text-ink-mid hover:text-ink-strong hover:border-chili-500 transition-colors"
              >
                <ArrowLeft size={16} />
              </button>
            ) : (
              <Link
                href="/dashboard"
                aria-label="Back to dashboard"
                className="shrink-0 grid place-items-center w-9 h-9 rounded-lg border border-line bg-surface text-ink-mid hover:text-ink-strong hover:border-chili-500 transition-colors"
              >
                <ArrowLeft size={16} />
              </Link>
            )}
            <div className="min-w-0">
              <h1 className="font-display text-lg font-semibold leading-tight truncate">{restaurantName} — POS</h1>
              <p className="text-ink-faint text-xs truncate">Cashier: {cashierName}</p>
            </div>
          </div>
          <ThemeToggle />
        </div>
        )}


        {/* last sale banner */}
        {lastReceipt && (
          <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-basil-500/40 bg-basil-500/10 px-4 py-2.5 text-sm text-basil-400">
            <span>
              <span>
                Order #{lastReceipt.orderNo} {lastReceipt.balance > 0 ? "saved" : "completed"} — Rs {fmt(lastReceipt.total)}
                {lastReceipt.balance > 0 && ` (Rs ${fmt(lastReceipt.balance)} still due)`}
                {lastReceipt.offline && " — saved on this device, uploads when online"}
              </span>
              {lastReceipt.pra && <span className="block mt-0.5">{lastReceipt.pra}</span>}
              {printNote && <span className="block mt-0.5 text-turmeric-400">{printNote}</span>}
            </span>
            <button onClick={() => setLastReceipt(null)} aria-label="Dismiss" className="shrink-0 opacity-70 hover:opacity-100">
              <X size={16} />
            </button>
          </div>
        )}

        {/* held tickets */}
        {!isRail && held.length > 0 && (
          <div className="mb-4 flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]">
            {held.map((t) => {
              const count = round2(t.cart.reduce((s, l) => s + l.qty, 0));
              return (
                <div key={t.id} className="relative shrink-0">
                  <button
                    onClick={() => resumeHeld(t)}
                    className="min-w-[140px] rounded-xl border border-line bg-surface hover:border-chili-500 px-3 py-2.5 text-left transition-colors"
                  >
                    <div className="flex items-center justify-between gap-3 mb-1.5">
                      <span className="text-[10px] font-bold uppercase tracking-wide text-chili-400">{TYPE_TAG[t.orderType]}</span>
                      <span className="rounded-full bg-chili-500/20 px-2 py-0.5 text-[10px] font-bold text-chili-400">Held</span>
                    </div>
                    <div className="text-sm font-semibold">{heldName(t)}</div>
                    <div className="text-[11px] text-ink-faint">
                      {count} item(s) · Rs {fmt(heldTotal(t))}
                    </div>
                  </button>
                  <button
                    onClick={() => discardHeld(t.id)}
                    aria-label="Discard held ticket"
                    className="absolute bottom-2 right-2 grid place-items-center w-5 h-5 rounded text-ink-faint hover:text-crimson-400"
                  >
                    <X size={12} />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {isRail && orderType === "dine_in" && (
          <TableStrip tables={tables} tableId={tableId} occupied={occupiedTables} onPick={setTableId} onOpenOrder={loadSaleForEdit} />
        )}
        {/* search */}
        <div className="mb-3 flex items-center gap-2">
          {shell && (
            <>
              <button type="button" onClick={shell.toggleSidebar} title="Show / hide side bar" aria-label="Show or hide side bar" className={BAR_BUTTON}>
                <PanelLeft size={17} />
              </button>
              <button type="button" onClick={shell.toggleTop} title={shell.topHidden ? "Show top bar" : "Hide top bar"} aria-label={shell.topHidden ? "Show top bar" : "Hide top bar"} className={BAR_BUTTON}>
                <PanelTop size={17} />
              </button>
            </>
          )}
        <div className="relative min-w-0 flex-1">
          <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-faint" />
          <input
            ref={searchRef}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setSearch("");
              // Enter on a single match adds it straight to the cart — fast for regulars
              if (e.key === "Enter" && visible.length === 1) {
                addToCart(visible[0]);
                setSearch("");
              }
            }}
            placeholder="Search menu…  ( / )"
            aria-label="Search menu"
            className="w-full rounded-xl border border-line bg-surface py-2.5 pl-10 pr-10 text-sm outline-none transition-colors placeholder:text-ink-faint focus:border-chili-500"
          />
          {search && (
            <button
              onClick={() => {
                setSearch("");
                searchRef.current?.focus();
              }}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-md text-ink-faint hover:text-ink-strong"
            >
              <X size={14} />
            </button>
          )}
        </div>
        </div>

        {/* categories */}
        {categories.length > 0 && (
          <div className="mb-4 flex flex-wrap gap-2">
            {["All", ...categories].map((c) => {
              const col = c === "All" ? null : catColors.get(c) ?? null;
              const on = category === c;
              const ur = settings.urdu && c !== "All" ? catUrdu.get(c) : undefined; // Urdu tab label when Urdu is on and the category has one
              // a category with a colour wears it; one without keeps the theme (chili) look
              const style = col
                ? on
                  ? { backgroundColor: col, borderColor: col, color: "#fff" }
                  : { backgroundColor: hexToRgba(col, 0.16), borderColor: hexToRgba(col, 0.6) }
                : undefined;
              return (
                <button
                  key={c}
                  onClick={() => setCategory(c)}
                  style={style}
                  className={`rounded-full border px-4 py-2 text-sm font-semibold transition-colors ${
                    col
                      ? on
                        ? ""
                        : "text-ink-strong hover:brightness-110"
                      : on
                        ? "bg-chili-500 border-chili-500 text-white"
                        : "bg-surface border-line text-ink-mid hover:border-chili-500/60"
                  }`}
                >
                  {ur ? (
                    <span dir="rtl" lang="ur" className="block text-base leading-[1.7]">
                      {ur}
                    </span>
                  ) : (
                    c
                  )}
                </button>
              );
            })}
          </div>
        )}

        {/* products */}
        {products === null ? (
          <PageLoader label="Loading menu…" />
        ) : products.length === 0 ? (
          <p className="text-ink-faint text-sm">
            No products yet — add some from <Link href="/menu" className="underline">Menu</Link>.
          </p>
        ) : (
          <div
            className="grid grid-cols-2 md:grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-3 transition-colors"
            // when a coloured category is selected the whole menu area follows its colour
            style={activeColor ? { backgroundColor: hexToRgba(activeColor, 0.1), padding: 12, borderRadius: 16 } : undefined}
          >
            {visible.map((p) => {
              const q = qtyInCart(p.id);
              const showImg = p.image_url && !brokenImgs[p.id];
              const col = categoryColorOf(p);
              const nm = displayName(p, settings.urdu);
              const urduShown = nm !== p.name;
              return (
                <button
                  key={p.id}
                  data-pos-card
                  onClick={() => addToCart(p)}
                  style={col ? { backgroundColor: hexToRgba(col, 0.16), borderColor: hexToRgba(col, 0.65) } : undefined}
                  className={`group overflow-hidden rounded-xl border text-center transition active:scale-[0.98] ${
                    col ? "hover:brightness-110" : "border-line bg-surface hover:border-chili-500"
                  }`}
                >
                  <div className="relative aspect-[16/10] bg-raised overflow-hidden">
                    {showImg ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={p.image_url as string}
                        alt={nm}
                        loading="lazy"
                        onError={() => setBrokenImgs((b) => ({ ...b, [p.id]: true }))}
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                    ) : (
                      <div className="grid h-full w-full place-items-center bg-gradient-to-br from-raised to-hover font-display text-3xl text-ink-faint">
                        {nm.charAt(0).toUpperCase()}
                      </div>
                    )}
                    {q > 0 && (
                      <span className="absolute right-2 top-2 grid min-w-[22px] h-[22px] place-items-center rounded-full bg-chili-500 px-1.5 text-xs font-bold text-white shadow">
                        {q}
                      </span>
                    )}
                  </div>
                  <div className="p-3 text-center">
                    <div className={`flex items-center justify-center ${urduShown ? "min-h-[4.9rem]" : "min-h-[3.6rem]"}`}>
                      <span
                        dir={urduShown ? "rtl" : undefined}
                        lang={urduShown ? "ur" : undefined}
                        className={`${ITEM_NAME_SIZE} block w-full text-center font-semibold line-clamp-2 ${urduShown ? "leading-[1.9]" : "leading-snug"}`}
                      >
                        {nm}
                      </span>
                    </div>
                    <div className="mt-1 text-center font-mono text-base font-semibold text-basil-400">Rs {fmt(p.price)}</div>
                  </div>
                </button>
              );
            })}
            {visible.length === 0 && (
              <p className="col-span-full text-sm text-ink-faint">
                {q ? `No items match “${search.trim()}”.` : "Nothing in this category."}
              </p>
            )}
          </div>
        )}
      </div>

      {/* ================= mobile: sticky cart bar + backdrop ================= */}
      {cart.length > 0 && (
        <div className="md:hidden fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface/95 backdrop-blur p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <button
            onClick={() => setSheetOpen(true)}
            className="flex w-full items-center justify-between rounded-xl bg-basil-500 active:bg-basil-600 px-4 py-3 text-white font-semibold"
          >
            <span className="flex items-center gap-2">
              <ShoppingBag size={18} />
              {itemCount} item{itemCount === 1 ? "" : "s"}
            </span>
            <span className="font-mono">Rs {fmt(subtotal + delivery)} · View order</span>
          </button>
        </div>
      )}
      {sheetOpen && <div className="md:hidden fixed inset-0 z-30 bg-black/50" onClick={() => setSheetOpen(false)} />}

      {/* ================= RIGHT: current order (side panel on md+, bottom sheet on mobile) ================= */}
      {!isRail && !isQuick && (
      <aside
        className={`flex flex-col border border-line bg-surface p-4 sm:p-5 transition-[transform,visibility] duration-300
          fixed inset-x-0 bottom-0 z-40 max-h-[88dvh] rounded-t-2xl shadow-2xl
          md:relative md:z-auto md:m-0 md:max-h-none md:w-[var(--side-w)] md:shrink-0 md:translate-y-0 md:rounded-none md:border-y-0 md:border-r-0 md:shadow-none md:visible
          ${sheetOpen ? "translate-y-0 max-md:visible" : "translate-y-full max-md:invisible max-md:[transition-delay:0s,.3s]"}`}
        style={{ ["--side-w" as string]: `${sideWidth}px` }}
      >
        {/* drag handle: the order panel's left edge (md and up) */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Drag to resize the order panel"
          title="Drag to resize (double-click to reset)"
          className={`absolute inset-y-0 -left-1.5 z-10 hidden w-3 cursor-col-resize touch-none md:block ${resizing ? "bg-chili-500/30" : "hover:bg-chili-500/20"}`}
          onDoubleClick={() => {
            setSideWidth(370);
            localStorage.setItem("rp_pos_side_w", "370");
          }}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            setResizing(true);
          }}
          onPointerMove={(e) => {
            if (resizing) setSideWidth(clampSide(window.innerWidth - e.clientX)); // the panel hugs the right edge
          }}
          onPointerUp={(e) => {
            e.currentTarget.releasePointerCapture(e.pointerId);
            setResizing(false);
            localStorage.setItem("rp_pos_side_w", String(clampSide(window.innerWidth - e.clientX)));
          }}
        />
        <div className="mb-3 flex items-center gap-2">
          <div className="grid flex-1 grid-cols-3 gap-2">
            {ORDER_TYPES.map((t) => (
              <button
                key={t.id}
                onClick={() => selectOrderType(t.id)}
                className={`flex flex-col items-center justify-center gap-0.5 rounded-xl border py-2.5 text-xs font-semibold transition-colors ${
                  orderType === t.id
                    ? "bg-chili-500/15 border-chili-500 text-chili-400"
                    : "bg-raised border-line text-ink-mid hover:border-chili-500/60"
                }`}
              >
                <span className="text-base leading-none">{t.icon}</span>
                {t.label}
              </button>
            ))}
          </div>
          <button
            onClick={() => setSheetOpen(false)}
            aria-label="Close order"
            className="md:hidden grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-raised text-ink-mid"
          >
            <X size={16} />
          </button>
        </div>

        {orderType === "dine_in" && (
          <SelectField value={tableId} onChange={(e) => setTableId(e.target.value)} className="mb-3">
            <option value="">Select table…</option>
            {tables.map((t) => (
              <option key={t.id} value={t.id}>
                Table {t.number} ({t.seats} seats)
              </option>
            ))}
          </SelectField>
        )}

        {orderType === "delivery" && editSale && (
          <SelectField value={areaId} onChange={(e) => onAreaChange(e.target.value)} className="mb-3">
            <option value="">Select delivery area…</option>
            {areas.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} (Rs {fmt(a.delivery_fee)})
              </option>
            ))}
          </SelectField>
        )}

        {editLoading && <p className="mb-3 rounded-lg border border-line bg-raised px-3 py-2 text-xs text-ink-mid">Loading the order…</p>}
        {editSale && (
          <div className="mb-3 space-y-2 rounded-xl border border-chili-500/40 bg-chili-500/10 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-bold text-chili-400">Editing order #{editSale.label}</span>
              <button onClick={leaveEdit} disabled={submitting} className="text-xs font-semibold text-ink-mid underline hover:text-ink-strong">
                Discard changes
              </button>
            </div>
            <input value={orderNote} onChange={(e) => setOrderNote(e.target.value)} placeholder="Order note (optional)" className={FIELD} />
            {settings.showDiscount && (
              <input
                inputMode="decimal"
                value={discountInput}
                onChange={(e) => setDiscountInput(e.target.value.replace(/[^\d.]/g, ""))}
                placeholder="Discount (Rs)"
                className={FIELD}
              />
            )}
            {error && <p className="text-xs text-crimson-400">{error}</p>}
          </div>
        )}

        <div className="rp-scroll flex-1 min-h-[80px] overflow-y-auto">
          {cart.length === 0 ? (
            <p className="py-4 text-sm text-ink-faint">Tap a product to start an order.</p>
          ) : (
            cart.map((l) => renderCartLine(l))
          )}
        </div>

        <div className="mt-3 border-t border-dashed border-line pt-3 space-y-1.5">
          <div className="flex justify-between text-sm text-ink-mid">
            <span>Subtotal</span>
            <span className="font-mono">Rs {fmt(subtotal)}</span>
          </div>
          {delivery > 0 && (
            <div className="flex justify-between text-sm text-ink-mid">
              <span>Delivery</span>
              <span className="font-mono">Rs {fmt(delivery)}</span>
            </div>
          )}
          {serviceCharge > 0 && (
            <div className="flex justify-between text-sm text-ink-mid">
              <span>{serviceLabel}</span>
              <span className="font-mono">Rs {fmt(serviceCharge)}</span>
            </div>
          )}
          <div className="flex items-baseline justify-between pt-1">
            <span className="font-mono text-base font-bold">Total (before tax)</span>
            <span className="font-mono text-lg font-bold">Rs {fmt(subtotal + delivery + serviceCharge)}</span>
          </div>
          <p className="text-[11px] text-ink-faint">
            {editSale
              ? "Tax is recalculated when you save the changes."
              : orderType === "delivery"
                ? "Delivery area, tax and customer info are set at checkout."
                : "Tax and customer info are set at checkout."}
          </p>
        </div>

        {editSale ? (
          <div className="mt-4 flex gap-2">
            <button
              onClick={leaveEdit}
              disabled={submitting}
              className="rounded-xl border border-line bg-raised hover:bg-hover px-4 py-3 text-sm font-semibold disabled:opacity-40"
            >
              Cancel
            </button>
            <button
              onClick={saveEdit}
              disabled={cart.length === 0 || submitting}
              className="flex-1 rounded-xl bg-basil-500 hover:bg-basil-600 disabled:opacity-40 text-white font-semibold py-3"
            >
              {submitting ? "Saving…" : "Save changes"}
            </button>
          </div>
        ) : (
        <div className="mt-4 flex gap-2">
          <button
            onClick={clearTicket}
            disabled={cart.length === 0}
            className="rounded-xl border border-line bg-raised hover:bg-hover px-4 py-3 text-sm font-semibold disabled:opacity-40"
          >
            Clear
          </button>
          <button
            onClick={holdCurrent}
            disabled={cart.length === 0}
            aria-label="Hold ticket"
            className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-raised hover:bg-hover px-3 py-3 text-sm font-semibold disabled:opacity-40"
          >
            <Pause size={14} />
            Hold
          </button>
          <button
            disabled={cart.length === 0}
            onClick={() => {
              setPayRows([{ id: 1, method: paymentMethods[0] ?? "Cash", amount: "" }]);
              setError("");
              setCheckoutOpen(true);
            }}
            className="flex-1 rounded-xl bg-basil-500 hover:bg-basil-600 disabled:opacity-40 text-white font-semibold py-3"
          >
            Checkout
          </button>
        </div>
        )}
      </aside>
      )}
      {isRail && railAside}
      {isQuick && (
        <QuickPanel
          open={sheetOpen}
          onClose={() => setSheetOpen(false)}
          width={sideWidth}
          resizeHandle={
            <>
            <LoadingOverlay show={submitting} />
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Drag to resize the order panel"
              className={`absolute inset-y-0 -left-1.5 z-10 hidden w-3 cursor-col-resize touch-none md:block ${resizing ? "bg-chili-500/30" : "hover:bg-chili-500/20"}`}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                setResizing(true);
              }}
              onPointerMove={(e) => {
                if (resizing) setSideWidth(clampSide(window.innerWidth - e.clientX));
              }}
              onPointerUp={(e) => {
                e.currentTarget.releasePointerCapture(e.pointerId);
                setResizing(false);
                localStorage.setItem("rp_pos_side_w", String(clampSide(window.innerWidth - e.clientX)));
              }}
            />
            </>
          }
          orderTypes={ORDER_TYPES}
          orderType={orderType}
          onOrderType={selectOrderType}
          tables={tables}
          tableId={tableId}
          onTable={setTableId}
          customerLabel={
            selectedCustomer ? `· ${selectedCustomer.name}` : custName.trim() || custPhone.trim() ? `· ${custName.trim() || custPhone.trim()}` : orderType === "delivery" ? "· address and area needed" : "(optional)"
          }
          customer={customerSection}
          lines={railCartLines}
          more={paymentSection}
          total={fmt(total)}
          methods={paymentMethods}
          method={primaryMethod}
          unpaid={quickUnpaid}
          onPay={(m) => {
            setQuickUnpaid(m === null);
            setPayRows([{ id: 1, method: m ?? paymentMethods[0] ?? "Cash", amount: "" }]);
          }}
          notice={railEditPanel}
          error={error}
          editing={
            editSale ? (
              <div className="flex gap-2">
                <button onClick={leaveEdit} disabled={submitting} className="rounded-xl border border-line bg-raised px-3 py-3 text-sm font-semibold disabled:opacity-40">
                  Close
                </button>
                {canCancel && (
                  <button
                    onClick={() => {
                      setCancelError("");
                      setCancelOpen(true);
                    }}
                    disabled={submitting}
                    className="rounded-xl border border-crimson-500/60 bg-crimson-500/10 px-3 py-3 text-sm font-semibold text-crimson-400 disabled:opacity-40"
                  >
                    Cancel order
                  </button>
                )}
                <button onClick={saveEdit} disabled={cart.length === 0 || submitting} className="flex-1 rounded-xl bg-basil-500 py-3 font-semibold text-white disabled:opacity-40">
                  {submitting ? "Saving…" : "Save changes"}
                </button>
              </div>
            ) : null
          }
          empty={cart.length === 0}
          busy={submitting}
          pending={pendingAction === "save" ? "save" : pendingAction ? (quickPrinting ? "print" : "kitchen") : null}
          showKitchen={settings.showKitchenPrint}
          showInvoice={settings.showPrintInvoice}
          onClear={clearTicket}
          onHold={holdCurrent}
          onKitchen={() => completeSale("kitchen")}
          onPrint={() => (settings.showKitchenPrint ? completeSale("kitchen", true) : completeSale("invoice"))}
          onSave={() => completeSale("save")}
          spinner={<Spinner size={16} />}
        />
      )}

      {/* ================= item note popup ================= */}
      {noteFor && (
        <div
          className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm sm:p-4"
          onMouseDown={(e) => e.target === e.currentTarget && setNoteFor(null)}
        >
          <div className="w-full sm:max-w-[420px] max-h-[90dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl border border-line bg-surface p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-semibold">{cart.find((l) => l.id === noteFor)?.name ?? "Item note"}</h3>
              <button
                onClick={() => setNoteFor(null)}
                aria-label="Close"
                className="grid h-8 w-8 place-items-center rounded-lg border border-line bg-raised text-ink-mid hover:text-ink-strong"
              >
                <X size={16} />
              </button>
            </div>
            {settings.notePresets.length > 0 && (
              <div className="mt-4 flex flex-wrap gap-2">
                {settings.notePresets.map((t) => {
                  const on = noteDraft.split(",").some((x) => x.trim().toLowerCase() === t.toLowerCase());
                  return (
                    <button
                      key={t}
                      type="button"
                      onClick={() => togglePreset(t)}
                      className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                        on ? "border-chili-500 bg-chili-500/15 text-chili-400" : "border-line bg-raised text-ink-mid hover:border-chili-500/60"
                      }`}
                    >
                      {t}
                    </button>
                  );
                })}
              </div>
            )}
            <textarea
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              rows={3}
              maxLength={300}
              autoFocus
              placeholder="Type a note for the kitchen…"
              className={`${FIELD} mt-4 resize-none`}
            />
            <div className="mt-4 flex justify-end gap-2">
              {noteDraft && (
                <button
                  type="button"
                  onClick={() => setNoteDraft("")}
                  className="rounded-xl border border-line bg-raised px-4 py-2.5 text-sm font-semibold hover:bg-hover"
                >
                  Clear
                </button>
              )}
              <button type="button" onClick={saveNote} className="rounded-xl bg-basil-500 px-6 py-2.5 text-sm font-bold text-white hover:bg-basil-600">
                Save note
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= checkout modal ================= */}
      {checkoutOpen && !isRail && (
        <div
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm sm:p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !submitting) setCheckoutOpen(false);
          }}
        >
          <div className="relative flex w-full sm:max-w-[820px] max-h-[94dvh] flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl border border-line bg-surface shadow-2xl">
            <div className="flex items-center justify-between border-b border-line px-5 py-4">
              <div>
                <h3 className="font-display text-lg font-semibold">Checkout</h3>
                <p className="text-xs text-ink-faint">
                  {orderType === "dine_in"
                    ? `Dine in${tables.find((t) => t.id === tableId) ? ` · Table ${tables.find((t) => t.id === tableId)!.number}` : ""}`
                    : TYPE_TAG[orderType]}
                  {" · "}
                  {itemCount} item{itemCount === 1 ? "" : "s"}
                </p>
              </div>
              <button
                onClick={() => !submitting && setCheckoutOpen(false)}
                aria-label="Close checkout"
                className="grid h-8 w-8 place-items-center rounded-lg border border-line bg-raised text-ink-mid hover:text-ink-strong"
              >
                <X size={16} />
              </button>
            </div>

            <div className="rp-scroll flex-1 overflow-y-auto overflow-x-hidden px-5 py-4">
              <div className="grid gap-6 md:grid-cols-2">
                {customerSection}
                {paymentSection}
              </div>

              {error && <p className="mt-4 text-crimson-400 text-sm">{error}</p>}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
              {settings.showKitchenPrint && (
                <button
                  onClick={() => completeSale("kitchen")}
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-raised hover:bg-hover px-4 py-2.5 text-sm font-bold disabled:opacity-50"
                >
                  {pendingAction === "kitchen" ? <Spinner size={14} /> : <span aria-hidden>🧑‍🍳</span>}
                  Kitchen Print
                </button>
              )}
              {settings.showPrintInvoice && (
                <button
                  onClick={() => completeSale("invoice")}
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-raised hover:bg-hover px-4 py-2.5 text-sm font-bold disabled:opacity-50"
                >
                  {pendingAction === "invoice" ? <Spinner size={14} /> : <span aria-hidden>🧾</span>}
                  Print Invoice
                </button>
              )}
              <button
                onClick={() => completeSale("save")}
                disabled={submitting}
                className="inline-flex flex-1 sm:flex-none items-center justify-center gap-1.5 rounded-xl bg-basil-500 hover:bg-basil-600 px-6 py-2.5 text-sm font-bold text-white disabled:opacity-50"
              >
                {pendingAction === "save" && <Spinner size={14} />}
                Save
              </button>
            </div>
            <LoadingOverlay show={submitting} />
          </div>
        </div>
      )}
      {(isRail || isQuick) && (
        <CancelOrderDialog
          open={cancelOpen && !!editSale}
          orderLabel={editSale ? `#${editSale.label}` : ""}
          stage={stageOf(editSale?.kitchen)}
          busy={cancelBusy}
          error={cancelError}
          onClose={() => setCancelOpen(false)}
          onConfirm={confirmCancelOrder}
        />
      )}
      <SessionHeartbeat />
      <NewOrderAlert />
      {isTauri() && (
        <ClockOutDialog
          open={clockOutOpen}
          onClose={() => setClockOutOpen(false)}
          onConfirmed={async () => {
            try {
              await invoke("staff_logout");
            } catch {
              /* still go back to the PIN screen */
            }
            window.location.href = "/login/staff";
          }}
        />
      )}
          {menuNotices.length > 0 && (
            <div role="alert" className="fixed left-1/2 top-3 z-[100] w-[min(92vw,460px)] -translate-x-1/2 rounded-lg border border-amber-500 bg-amber-50 p-3 text-xs text-amber-900 shadow-lg">
              <div className="mb-1 font-semibold">The menu changed</div>
              {menuNotices.map((n) => (
                <div key={n}>{n}</div>
              ))}
              {menuChanges.length > 0 && (
                <button type="button" className="mt-1 underline" onClick={() => setMenuChanges([])}>
                  OK
                </button>
              )}
            </div>
          )}
          {dialog}
</main>
  );
}
