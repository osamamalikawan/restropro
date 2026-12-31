"use client";
import { flushPra, testPra } from "@/lib/desktop/pra";
import { withDevice, setDeviceSetting, DEVICE_KEYS } from "@/lib/device-settings";
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "@/lib/posData";
import { getPosLayout, setPosLayout, type PosLayout } from "@/lib/pos-layout";
import { LoadingOverlay, PageLoader, Spinner } from "@/components/ui/loading";
import { ReorderableList } from "@/components/ui/reorderable-list";
import { RECEIPT_TEMPLATES, DUMMY_SALE, type ReceiptTemplateId } from "@/components/receipt/templates";

type Settings = {
  service_charge_rate: number;
  cash_tax_rate: number;
  card_tax_rate: number;
  pos_show_kitchen_print: boolean;
  pos_show_print_invoice: boolean;
  kitchen_slip_per_item?: boolean;
  kitchen_slip_template?: string;
  receipt_logo?: string | null;
  printer_name: string | null;
  paper_width: string;
  connection: string;
  auto_print: boolean;
  receipt_header: string | null;
  receipt_footer: string | null;
  pra_enabled?: boolean;
  pra_environment?: string;
  pra_pct_code?: string;
  receipt_template: string;
  show_discount?: boolean;
  pos_price_editable?: boolean;
  pos_qty_editable?: boolean;
  pos_name_editable?: boolean;
  urdu_enabled?: boolean;
  note_presets?: string[];
};

/** Desktop app: pull the freshly saved settings / lists into this computer straight away (the POS
 *  reads its saved copy, which would otherwise only update at the next scheduled sync). */
function refreshDeviceData() {
  if (isTauri()) invoke("sync_now", { retryRejected: false }).catch(() => {});
}

type PaymentMethod = { id: string; name: string };
type Table = { id: string; number: string; seats: number };
type Area = { id: string; name: string; delivery_fee: number };

/** Matches the prototype's view-settings + view-paymentMethods + view-tablesDelivery: the
 *  four original Settings panels, Payment Methods, and Tables & Delivery Areas all folded
 *  into this one page (see app/(restaurant)/dashboard/payment-methods/page.tsx and
 *  .../tables-delivery/page.tsx, which now only redirect here). Which sections render is
 *  controlled by the props the server page passes down — see settings/page.tsx for how
 *  those map to the "settings" and "tables" module permissions. */
export function SettingsClient({
  canSettings,
  canTables,
  canManageTables,
}: {
  canSettings: boolean;
  canTables: boolean;
  canManageTables: boolean;
}) {
  const [loading, setLoading] = useState(true);
  const [restName, setRestName] = useState("");
  const [address, setAddress] = useState("");
  const [phone, setPhone] = useState("");
  const [s, setS] = useState<Settings | null>(null);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);

  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [newMethod, setNewMethod] = useState("");
  const [methodError, setMethodError] = useState("");

  const [tables, setTables] = useState<Table[]>([]);
  const [tableNo, setTableNo] = useState("");
  const [tableSeats, setTableSeats] = useState("4");
  const [areas, setAreas] = useState<Area[]>([]);
  const [areaName, setAreaName] = useState("");
  const [areaFee, setAreaFee] = useState("0");
  const [tablesError, setTablesError] = useState("");
  const [newPreset, setNewPreset] = useState("");

  useEffect(() => {
    (async () => {
      const tasks: Promise<void>[] = [];

      if (canSettings) {
        tasks.push(
          fetch("/api/settings")
            .then((r) => r.json().then((data) => ({ ok: r.ok, data })))
            .then(({ ok, data }) => {
              if (ok) {
                if (data.restaurant) {
                  setRestName(data.restaurant.name ?? "");
                  setAddress(data.restaurant.address ?? "");
                  setPhone(data.restaurant.phone ?? "");
                }
                setS(withDevice(data.settings));
              }
            })
        );
        tasks.push(loadMethods());
      }
      if (canTables) tasks.push(loadTables(), loadAreas());

      await Promise.all(tasks);
      setLoading(false);
    })();
  }, []);

  function addPreset() {
    const t = newPreset.trim();
    if (!t || !s) return;
    const list = s.note_presets ?? [];
    if (list.some((x) => x.toLowerCase() === t.toLowerCase())) {
      setNewPreset("");
      return;
    }
    set("note_presets", [...list, t]);
    setNewPreset("");
  }

  async function loadMethods() {
    const res = await fetch("/api/payment-methods");
    const data = await res.json();
    if (res.ok) setMethods(data.methods ?? []);
  }

  async function loadTables() {
    const res = await fetch("/api/tables");
    const data = await res.json();
    if (res.ok) setTables(data.tables ?? []);
  }
  async function loadAreas() {
    const res = await fetch("/api/delivery-areas");
    const data = await res.json();
    if (res.ok) setAreas(data.areas ?? []);
  }

  async function addTable() {
    if (!tableNo.trim()) return;
    setTablesError("");
    const res = await fetch("/api/tables", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ op: "insert", row: { number: tableNo.trim(), seats: Number(tableSeats), is_active: true } }),
    });
    if (!res.ok) {
      setTablesError((await res.json()).error);
      return;
    }
    setTableNo("");
    loadTables();
    refreshDeviceData();
  }
  async function removeTable(id: string) {
    setTablesError("");
    const res = await fetch("/api/tables", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "delete", row: { id } }) });
    if (!res.ok) {
      setTablesError((await res.json()).error);
      return;
    }
    loadTables();
    refreshDeviceData();
  }

  async function addArea() {
    if (!areaName.trim()) return;
    setTablesError("");
    const res = await fetch("/api/delivery-areas", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ op: "insert", row: { name: areaName.trim(), delivery_fee: Number(areaFee), is_active: true } }),
    });
    if (!res.ok) {
      setTablesError((await res.json()).error);
      return;
    }
    setAreaName("");
    setAreaFee("0");
    loadAreas();
    refreshDeviceData();
  }
  async function removeArea(id: string) {
    setTablesError("");
    const res = await fetch("/api/delivery-areas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "delete", row: { id } }) });
    if (!res.ok) {
      setTablesError((await res.json()).error);
      return;
    }
    loadAreas();
    refreshDeviceData();
  }

  async function addMethod() {
    const name = newMethod.trim();
    if (!name) {
      setMethodError("Enter a payment method name");
      return;
    }
    setMethodError("");
    const res = await fetch("/api/payment-methods", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ op: "insert", row: { name } }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMethodError(data.error);
      return;
    }
    setNewMethod("");
    loadMethods();
    refreshDeviceData();
  }

  async function removeMethod(m: PaymentMethod) {
    setMethodError("");
    const res = await fetch("/api/payment-methods", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ op: "delete", row: { id: m.id } }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMethodError(data.error);
      return;
    }
    setMethods((prev) => prev.filter((x) => x.id !== m.id));
    refreshDeviceData();
  }

  const [savingSection, setSavingSection] = useState<string | null>(null);

  /** Show the new order at once, save it, and undo (with a message) if the server refuses. */
  async function reorder<T extends { id: string }>(
    kind: "payment_methods" | "tables" | "delivery_areas",
    current: T[],
    next: T[],
    apply: (rows: T[]) => void,
    fail: (message: string) => void
  ) {
    apply(next);
    const res = await fetch("/api/reorder", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind, ids: next.map((r) => r.id) }),
    }).catch(() => null);
    if (!res || !res.ok) {
      apply(current);
      fail(res ? ((await res.json().catch(() => ({}))).error ?? "Could not save the new order") : "Could not reach the server.");
      return;
    }
    refreshDeviceData();
  }

  async function save(section: string, body: Record<string, unknown>, okMessage: string) {
    setMsg(null);
    setSavingSection(section);
    const res = await fetch("/api/settings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    setSavingSection(null);
    if (!res.ok) {
      setMsg({ text: data.error || "Could not save", error: true });
      return;
    }
    setMsg({ text: okMessage });
    setTimeout(() => setMsg(null), 2500);
    refreshDeviceData();
  }

  async function saveLogo(logo: string | null) {
    set("receipt_logo", logo);
    await save("receipt-logo", { receiptLogo: logo }, logo ? "Logo saved" : "Logo removed");
  }

  /** Shrinks the picked picture to receipt size before saving it. */
  function uploadLogo(file?: File) {
    if (!file) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 360 / img.width, 160 / img.height);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.width * k));
      canvas.height = Math.max(1, Math.round(img.height * k));
      canvas.getContext("2d")?.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      saveLogo(canvas.toDataURL("image/png"));
    };
    img.onerror = () => setMsg({ text: "Couldn't read that image", error: true });
    img.src = url;
  }

  function set<K extends keyof Settings>(key: K, value: Settings[K]) {
    if (DEVICE_KEYS.includes(key as string)) setDeviceSetting(key as string, value);
    setS((prev) => (prev ? { ...prev, [key]: value } : prev));
  }

  function scrollToSection(id: string) {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  if (loading) {
    return (
      <main className="p-6 md:p-8">
        <PageLoader label="Loading settings…" />
      </main>
    );
  }

  const SECTIONS = [
    ...(canSettings
      ? [
          { id: "profile", label: "Restaurant profile" },
          { id: "payment-methods", label: "Payment methods" },
        ]
      : []),
    ...(canTables ? [{ id: "tables", label: "Tables & Delivery" }] : []),
    ...(canSettings
      ? [
          { id: "pos-tax", label: "Tax" },
          { id: "this-device", label: "This device" },
          { id: "receipt-templates", label: "Receipt templates" },
          { id: "pra", label: "PRA invoicing" },
        ]
      : []),
  ];

  return (
    <main className="p-6 md:p-8">
      {/* Scroll nav — sticks to the top of the page as you scroll, jumps to each panel below */}
      <div className="sticky top-0 z-10 -mx-6 md:-mx-8 px-6 md:px-8 py-3 mb-6 bg-canvas/95 backdrop-blur border-b border-line-soft flex gap-2 overflow-x-auto">
        {SECTIONS.map((sec) => (
          <button
            key={sec.id}
            onClick={() => scrollToSection(sec.id)}
            className="shrink-0 text-xs font-semibold px-3 py-1.5 rounded-full border border-line text-ink-mid hover:text-ink-strong hover:border-chili-500 transition-colors"
          >
            {sec.label}
          </button>
        ))}
      </div>

      {msg && <p className={`text-sm mb-4 ${msg.error ? "text-crimson-400" : "text-basil-400"}`}>{msg.text}</p>}

      <div className="grid md:grid-cols-2 gap-6 items-stretch">
        {canSettings && s && (
          <>
        <h2 className="md:col-span-2 text-lg font-display font-semibold text-ink-strong">All devices</h2>
        {/* Restaurant profile */}
        <div id="profile" className="scroll-mt-20">
          <Panel
            title="Restaurant profile"
            subtitle="Shown on receipts and the staff login screen"
            loading={savingSection === "profile"}
            footer={
              <SaveButton
                loading={savingSection === "profile"}
                onClick={() =>
                  save(
                    "profile",
                    { restaurantName: restName, address, phone, serviceChargeRate: s.service_charge_rate },
                    "Settings saved"
                  )
                }
              >
                Save profile
              </SaveButton>
            }
          >
            <Field label="Restaurant name">
              <input value={restName} onChange={(e) => setRestName(e.target.value)} className="input" />
            </Field>
            <Field label="Default dine-in service charge (%)">
              <input
                type="number"
                value={s.service_charge_rate}
                onChange={(e) => set("service_charge_rate", Number(e.target.value))}
                className="input"
              />
            </Field>
            <Field label="Address">
              <input value={address} onChange={(e) => setAddress(e.target.value)} className="input" />
            </Field>
            <Field label="Phone">
              <input value={phone} onChange={(e) => setPhone(e.target.value)} className="input" />
            </Field>
          </Panel>
        </div>

        {/* Payment methods — one panel, so it lives here instead of its own page */}
        <div id="payment-methods" className="scroll-mt-20">
          <Panel title="Payment methods" subtitle="Options customers can split payment across">
            <div className="mb-3">
              <ReorderableList
                items={methods}
                onChange={(next) => reorder("payment_methods", methods, next, setMethods, setMethodError)}
                renderRow={(m) => (
                  <>
                    <span>{m.name}</span>
                    <button onClick={() => removeMethod(m)} className="text-ink-faint hover:text-crimson-400 text-xs">
                      ✕
                    </button>
                  </>
                )}
              />
              {methods.length === 0 && <p className="text-xs text-ink-faint">No payment methods enabled — add one below.</p>}
              {methods.length > 1 && <p className="mt-2 text-[11px] text-ink-faint">Drag or use the arrows to change the order shown at checkout.</p>}
            </div>
            {methodError && <p className="text-xs text-crimson-400 mb-2">{methodError}</p>}
            <div className="flex gap-2">
              <input
                value={newMethod}
                onChange={(e) => setNewMethod(e.target.value)}
                placeholder="e.g. UPaisa"
                className="flex-1 rounded-lg bg-raised border border-line px-3 py-2 text-sm"
              />
              <button
                onClick={addMethod}
                className="rounded-md bg-chili-500 hover:bg-chili-600 text-white text-sm font-semibold px-4 py-2 transition-colors shrink-0"
              >
                Add
              </button>
            </div>
          </Panel>
        </div>
          </>
        )}

        {/* Tables & Delivery Areas — moved here from its own page */}
        {canTables && (
          <div id="tables" className="scroll-mt-20 md:col-span-2 grid md:grid-cols-2 gap-6">
            <Panel
              title="Tables"
              subtitle="Dine-in table numbers and seat counts"
              footer={
                canManageTables && (
                  <div className="flex gap-2">
                    <input
                      value={tableNo}
                      onChange={(e) => setTableNo(e.target.value)}
                      placeholder="e.g. 12"
                      className="flex-1 rounded-lg bg-raised border border-line px-3 py-2 text-sm"
                    />
                    <input
                      value={tableSeats}
                      onChange={(e) => setTableSeats(e.target.value)}
                      type="number"
                      placeholder="Seats"
                      className="w-20 rounded-lg bg-raised border border-line px-3 py-2 text-sm"
                    />
                    <button onClick={addTable} className="rounded-md bg-chili-500 hover:bg-chili-600 text-white text-sm font-semibold px-4 shrink-0">
                      Add
                    </button>
                  </div>
                )
              }
            >
              {tablesError && <p className="text-xs text-crimson-400 mb-2">{tablesError}</p>}
              <div>
                <ReorderableList
                  items={tables}
                  disabled={!canManageTables}
                  onChange={(next) => reorder("tables", tables, next, setTables, setTablesError)}
                  renderRow={(t) => (
                    <>
                      <span>
                        Table {t.number} <span className="text-ink-faint">({t.seats} seats)</span>
                      </span>
                      {canManageTables && (
                        <button onClick={() => removeTable(t.id)} className="text-ink-faint hover:text-crimson-400 text-xs">
                          ✕
                        </button>
                      )}
                    </>
                  )}
                />
                {tables.length === 0 && <p className="text-xs text-ink-faint">No tables yet.</p>}
                {canManageTables && tables.length > 1 && <p className="mt-2 text-[11px] text-ink-faint">Drag or use the arrows to change the order in the POS.</p>}
              </div>
            </Panel>

            <Panel
              title="Delivery areas"
              subtitle="Coverage areas and delivery fees"
              footer={
                canManageTables && (
                  <div className="flex gap-2">
                    <input
                      value={areaName}
                      onChange={(e) => setAreaName(e.target.value)}
                      placeholder="e.g. Gulgasht Colony"
                      className="flex-1 rounded-lg bg-raised border border-line px-3 py-2 text-sm"
                    />
                    <input
                      value={areaFee}
                      onChange={(e) => setAreaFee(e.target.value)}
                      type="number"
                      placeholder="Fee"
                      className="w-20 rounded-lg bg-raised border border-line px-3 py-2 text-sm"
                    />
                    <button onClick={addArea} className="rounded-md bg-chili-500 hover:bg-chili-600 text-white text-sm font-semibold px-4 shrink-0">
                      Add
                    </button>
                  </div>
                )
              }
            >
              <div>
                <ReorderableList
                  items={areas}
                  disabled={!canManageTables}
                  onChange={(next) => reorder("delivery_areas", areas, next, setAreas, setTablesError)}
                  renderRow={(a) => (
                    <>
                      <span>
                        {a.name} <span className="text-ink-faint">— fee Rs {a.delivery_fee}</span>
                      </span>
                      {canManageTables && (
                        <button onClick={() => removeArea(a.id)} className="text-ink-faint hover:text-crimson-400 text-xs">
                          ✕
                        </button>
                      )}
                    </>
                  )}
                />
                {areas.length === 0 && <p className="text-xs text-ink-faint">No areas yet.</p>}
                {canManageTables && areas.length > 1 && <p className="mt-2 text-[11px] text-ink-faint">Drag or use the arrows to change the order in the POS.</p>}
              </div>
            </Panel>
          </div>
        )}

        {canSettings && s && (
          <>
        {/* POS, Tax & Invoicing controls */}
        <div id="pos-tax" className="scroll-mt-20">
          <Panel
            title="Tax rates"
            subtitle="Used at checkout on every device"
            loading={savingSection === "pos-tax"}
            footer={
              <SaveButton
                loading={savingSection === "pos-tax"}
                onClick={() =>
                  save(
                    "pos-tax",
                    {
                      cashTaxRate: s.cash_tax_rate,
                      cardTaxRate: s.card_tax_rate,
                    },
                    "Tax rates saved"
                  )
                }
              >
                Save tax rates
              </SaveButton>
            }
          >
            <div className="grid grid-cols-2 gap-3">
              <Field label="Cash tax rate (%)">
                <input type="number" value={s.cash_tax_rate} onChange={(e) => set("cash_tax_rate", Number(e.target.value))} className="input" />
              </Field>
              <Field label="Card tax rate (%)">
                <input type="number" value={s.card_tax_rate} onChange={(e) => set("card_tax_rate", Number(e.target.value))} className="input" />
              </Field>
            </div>
            <p className="text-xs text-ink-faint -mt-1 mb-3.5">
              Checkout shows only the tax that applies to the payment method currently selected.
            </p>
          </Panel>
        </div>

        {/* Quick notes for order items */}
        <div id="item-notes" className="scroll-mt-20">
          <Panel
            title="Item note shortcuts"
            subtitle="Quick-pick chips shown when a cashier taps an item in the order panel"
            loading={savingSection === "item-notes"}
            footer={
              <SaveButton
                loading={savingSection === "item-notes"}
                onClick={() => save("item-notes", { notePresets: s.note_presets ?? [] }, "Note shortcuts saved")}
              >
                Save shortcuts
              </SaveButton>
            }
          >
            <ReorderableList
              items={(s.note_presets ?? []).map((t) => ({ id: t, text: t }))}
              onChange={(next) => set("note_presets", next.map((x) => x.text))}
              renderRow={(item) => (
                <>
                  <span>{item.text}</span>
                  <button
                    onClick={() => set("note_presets", (s.note_presets ?? []).filter((x) => x !== item.text))}
                    className="text-ink-faint hover:text-crimson-400 text-xs"
                  >
                    ✕
                  </button>
                </>
              )}
            />
            {(s.note_presets ?? []).length === 0 && <p className="text-xs text-ink-faint">No shortcuts yet.</p>}
            <div className="mt-3 flex gap-2">
              <input
                value={newPreset}
                onChange={(e) => setNewPreset(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && addPreset()}
                placeholder="e.g. Extra Spices"
                className="input flex-1"
              />
              <button onClick={addPreset} className="rounded-lg border border-line bg-raised px-4 text-sm font-semibold hover:bg-hover">
                Add
              </button>
            </div>
            <p className="mt-2 text-[11px] text-ink-faint">Drag or use the arrows to change the order shown in the POS.</p>
          </Panel>
        </div>

        <h2 id="this-device" className="scroll-mt-20 md:col-span-2 mt-2 text-lg font-display font-semibold text-ink-strong">
          This device only <span className="text-xs font-normal text-ink-faint">Saved on this computer or browser. Switches save immediately.</span>
        </h2>
        <div id="pos-device" className="scroll-mt-20">
          <Panel title="POS controls" subtitle="What the POS on this device shows and allows">
            <ToggleRow label='Show "Kitchen Print" button' on={s.pos_show_kitchen_print} onChange={(v) => set("pos_show_kitchen_print", v)} />
            <ToggleRow label='Show "Print Invoice" button' on={s.pos_show_print_invoice} onChange={(v) => set("pos_show_print_invoice", v)} />
            <ToggleRow label="Separate kitchen slip for each category" on={s.kitchen_slip_per_item === true} onChange={(v) => set("kitchen_slip_per_item", v)} />
            <div className="mb-3.5">
              <span className="text-sm text-ink-mid">Kitchen slip design</span>
              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {[
                  { id: "standard", label: "Standard", hint: "Large items and quantities, no prices" },
                  { id: "total", label: "With total", hint: "Item amounts and the invoice total" },
                ].map((o) => (
                  <button
                    key={o.id}
                    type="button"
                    onClick={() => set("kitchen_slip_template", o.id)}
                    className={`rounded-xl border p-3 text-left transition-colors ${
                      (s.kitchen_slip_template ?? "standard") === o.id ? "border-chili-500 bg-chili-500/10" : "border-line bg-raised hover:border-chili-500/60"
                    }`}
                  >
                    <span className="block text-sm font-semibold">{o.label}</span>
                    <span className="block text-xs text-ink-faint">{o.hint}</span>
                  </button>
                ))}
              </div>
            </div>
            <ToggleRow label="Allow discounts at checkout" on={s.show_discount !== false} onChange={(v) => set("show_discount", v)} />
            <ToggleRow label="Type item price in cart" on={s.pos_price_editable === true} onChange={(v) => set("pos_price_editable", v)} />
            <ToggleRow label="Type item quantity in cart" on={s.pos_qty_editable !== false} onChange={(v) => set("pos_qty_editable", v)} />
            <p className="-mt-2 mb-3.5 text-xs text-ink-faint">
              Price: type the amount of a line (e.g. Rs 500) and the quantity is calculated from it. Quantity: type the quantity; when off, the + and - buttons still work.
            </p>
            <ToggleRow label="Edit Item Name in POS" on={s.pos_name_editable === true} onChange={(v) => set("pos_name_editable", v)} />
            <p className="-mt-2 mb-3.5 text-xs text-ink-faint">
              Numbers with a space on both sides, like &quot;( 1 Egg 2 Shami )&quot;, can be changed in the cart. The change goes to the invoice and the sale only; the product stays as it is.
            </p>
            <PosLayoutPicker />
            <ToggleRow label="Show item & category names in Urdu" on={s.urdu_enabled === true} onChange={(v) => set("urdu_enabled", v)} noMargin />
            <p className="mt-1.5 text-xs text-ink-faint">
              When on, the POS, kitchen slip and invoice use each item's Urdu name, and the POS category tabs use each category's Urdu name (add them under Menu or Products). Anything without an Urdu name keeps its English name.
            </p>
          </Panel>
        </div>
        <div id="printers" className="scroll-mt-20">
          <Panel title="Printer settings" subtitle="Receipt and kitchen printers of this computer">
            <a href="/printer-settings" className="text-sm font-semibold text-chili-500">Open printer settings</a>
            <p className="mt-2 text-xs text-ink-faint">With no printer set up, printing opens the Windows print dialog.</p>
          </Panel>
        </div>

        {/* Receipt design templates — spans both columns, needs room for 4 side-by-side previews */}
        <div id="receipt-templates" className="scroll-mt-20 md:col-span-2">
          <Panel
            title="Receipt templates"
            subtitle="Pick the design printed on every invoice and set the paper size and notes. Printers themselves are set up under Printer settings."
          >
            <div className="grid sm:grid-cols-3 gap-3 mb-5">
              <Field label="Paper width">
                <select value={s.paper_width} onChange={(e) => set("paper_width", e.target.value)} className="input">
                  <option>80mm</option>
                  <option>58mm</option>
                </select>
              </Field>
              <Field label="Receipt header note">
                <input value={s.receipt_header ?? ""} onChange={(e) => set("receipt_header", e.target.value)} className="input" />
              </Field>
              <Field label="Receipt footer note">
                <input value={s.receipt_footer ?? ""} onChange={(e) => set("receipt_footer", e.target.value)} className="input" />
              </Field>
            </div>
            <div className="mb-5">
              <p className="mb-1.5 text-xs font-semibold">Receipt logo</p>
              <div className="flex flex-wrap items-center gap-3">
                {s.receipt_logo && <img src={s.receipt_logo} alt="Receipt logo" className="h-14 max-w-[180px] rounded border border-line bg-white object-contain p-1" />}
                <input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => { uploadLogo(e.target.files?.[0]); e.target.value = ""; }} className="text-xs" />
                {s.receipt_logo && (
                  <button type="button" onClick={() => saveLogo(null)} className="text-xs font-semibold text-chili-500">Remove</button>
                )}
              </div>
              <p className="mt-1.5 text-xs text-ink-faint">Printed at the top of every invoice. PRA invoices show the PRA logo beside it. Dark logos print best.</p>
            </div>
            <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-4">
              {RECEIPT_TEMPLATES.map((t) => {
                const selected = s.receipt_template === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => set("receipt_template", t.id)}
                    className={`text-left rounded-xl border p-3 transition ${
                      selected ? "border-chili-500 ring-1 ring-chili-500" : "border-line hover:border-chili-500/50"
                    }`}
                    style={{ background: "rgb(var(--bg-raised))" }}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-sm font-semibold text-ink-strong">{t.name}</span>
                      {selected && (
                        <span className="text-[10px] font-bold uppercase tracking-wide text-chili-500 bg-chili-500/10 rounded-full px-2 py-0.5">
                          Selected
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-ink-mid mb-3">{t.description}</p>
                    <div className="rounded-lg overflow-hidden flex justify-center py-3" style={{ background: "#e8e8e8" }}>
                      <div style={{ transform: "scale(0.72)", transformOrigin: "top center" }}>
                        <t.Component
                          restaurant={{ name: restName || "Your Restaurant", address, phone }}
                          settings={{
                            receipt_header: s.receipt_header,
                            receipt_footer: s.receipt_footer,
                          }}
                          sale={DUMMY_SALE}
                        />
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-ink-faint mt-3">
              Preview uses a sample order — your restaurant's actual name, address and phone above are real.{" "}
              The PRA block is printed only when PRA invoicing is on for this device.
            </p>
          </Panel>
        </div>

        {/* PRA e-IMS invoicing (Punjab Revenue Authority) */}
        <div id="pra" className="scroll-mt-20 md:col-span-2">
          <Panel title="PRA Invoicing (Punjab)" subtitle="This device only: paid sales are sent to PRA and the receipt shows the PRA invoice number and QR">
            <PraTills />
            <ul className="mt-3 list-disc pl-5 text-xs text-ink-faint space-y-1">
              <li>With PRA on, service and delivery charges are taxed too and appear on the PRA invoice.</li>
              <li>Card, wallet and QR payments use the Card tax rate; cash, cheque and bank transfer use the Cash tax rate.</li>
              <li>Invoices are sent only by the desktop app. Sales made in a web browser are not reported to PRA.</li>
              <li>Orders already reported to PRA live cannot be edited or cancelled here yet.</li>
            </ul>
          </Panel>
        </div>
          </>
        )}
      </div>

      <style jsx>{`
        .input {
          width: 100%;
          border-radius: 0.5rem;
          background: rgb(var(--bg-raised));
          border: 1px solid rgb(var(--line));
          padding: 0.5rem 0.75rem;
          font-size: 0.875rem;
          margin-top: 0.25rem;
          color: rgb(var(--ink-strong));
        }
      `}</style>
    </main>
  );
}

function Panel({
  title,
  subtitle,
  badge,
  headerRight,
  footer,
  children,
  loading = false,
}: {
  title: string;
  subtitle: string;
  badge?: string;
  headerRight?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
  loading?: boolean;
}) {
  return (
    <div className="relative rounded-xl border border-line bg-surface p-6 h-full flex flex-col">
      <div className="flex items-start justify-between mb-4">
        <div>
          <h3 className="font-display font-semibold text-ink-strong text-[15px]">{title}</h3>
          <div className="text-xs text-ink-faint mt-0.5">{subtitle}</div>
        </div>
        {badge && <span className="text-[10px] font-semibold px-2 py-1 rounded-full bg-basil-500/20 text-basil-400 shrink-0">{badge}</span>}
        {headerRight}
      </div>
      <div className="flex-1">{children}</div>
      {footer && <div className="pt-3.5">{footer}</div>}
      <LoadingOverlay show={loading} />
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block mb-3.5">
      <span className="text-xs font-semibold text-ink-mid">{label}</span>
      {children}
    </label>
  );
}

function Switch({ on, onChange, title }: { on: boolean; onChange: (v: boolean) => void; title?: string }) {
  return (
    <button
      type="button"
      title={title}
      onClick={() => onChange(!on)}
      className={`w-10 h-6 rounded-full flex items-center px-0.5 transition-colors shrink-0 ${on ? "bg-chili-500 justify-end" : "bg-raised border border-line justify-start"}`}
    >
      <span className="w-5 h-5 rounded-full bg-white shadow" />
    </button>
  );
}

/** POS screen for this device. Saved on this device straight away (no Save button needed). */
function PosLayoutPicker() {
  const [v, setV] = useState<PosLayout>("classic");
  useEffect(() => setV(getPosLayout()), []);
  const options: { id: PosLayout; label: string; hint: string }[] = [
    { id: "classic", label: "Classic", hint: "Menu and order panel, checkout in a popup" },
    { id: "rail", label: "Orders rail", hint: "Active orders with timers on the left, checkout inside the order panel" },
    { id: "quick", label: "Quick sale", hint: "One screen: tap items, choose payment, Kitchen or Print. Enter prints the kitchen slip" },
  ];
  return (
    <div className="mb-3.5">
      <span className="text-sm text-ink-mid">POS layout on this device</span>
      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
        {options.map((o) => (
          <button
            key={o.id}
            type="button"
            onClick={() => {
              setV(o.id);
              setPosLayout(o.id);
            }}
            className={`rounded-xl border p-3 text-left transition-colors ${
              v === o.id ? "border-chili-500 bg-chili-500/10" : "border-line bg-raised hover:border-chili-500/60"
            }`}
          >
            <span className="block text-sm font-semibold">{o.label}</span>
            <span className="block text-xs text-ink-faint">{o.hint}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function ToggleRow({ label, on, onChange, noMargin }: { label: string; on: boolean; onChange: (v: boolean) => void; noMargin?: boolean }) {
  return (
    <div className={`flex items-center justify-between ${noMargin ? "" : "mb-3.5"}`}>
      <span className="text-sm text-ink-mid">{label}</span>
      <Switch on={on} onChange={onChange} />
    </div>
  );
}

function SaveButton({ onClick, children, loading = false }: { onClick: () => void; children: React.ReactNode; loading?: boolean }) {
  return (
    <button
      onClick={onClick}
      disabled={loading}
      className="inline-flex items-center gap-1.5 rounded-md bg-chili-500 hover:bg-chili-600 disabled:opacity-60 text-white text-sm font-semibold px-4 py-2 transition-colors"
    >
      {loading && <Spinner size={14} />}
      {children}
    </button>
  );
}

type PraTill = { kind: "web" | "device"; label: string; posId: string; hasToken: boolean; tokenHint: string; enabled: boolean; environment: string; pctCode: string };

/** PRA POS ID + access token for THIS device's till. Every device (each desktop till, and the browser) is set up on
 *  its own: open Settings on that device. The token is write-only, it is never shown again. */
function PraTills() {
  const [draft, setDraft] = useState<{ enabled?: boolean; environment?: string; pctCode?: string }>({});
  const [till, setTill] = useState<PraTill | null | undefined>(undefined);
  const [posId, setPosId] = useState<string | null>(null);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);
  const [retryNote, setRetryNote] = useState<{ text: string; error?: boolean } | null>(null);
  const field = "w-full rounded-lg border border-line bg-raised px-3 py-2 text-sm text-ink-strong";

  async function load() {
    const res = await fetch("/api/pra/tills");
    const d = await res.json().catch(() => ({}));
    setTill(res.ok ? (d.till as PraTill) : null);
    if (!res.ok) setNote({ text: d.error || "Could not load this till", error: true });
  }
  useEffect(() => {
    load();
  }, []);

  const enabled = draft.enabled ?? till?.enabled ?? false;
  const environment = draft.environment ?? till?.environment ?? "sandbox";
  const pctCode = draft.pctCode ?? till?.pctCode ?? "98012000";

  async function saveTill() {
    setBusy("save");
    const res = await fetch("/api/pra/tills", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ posId: posId ?? till?.posId ?? "", token: token || undefined, enabled, environment, pctCode }),
    });
    const d = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) return setNote({ text: d.error || "Could not save", error: true });
    setPosId(null);
    setDraft({});
    setToken("");
    refreshDeviceData();
    await load();
    setNote({ text: "Saved for this device" });
  }

  async function testTill() {
    if (!isTauri()) return setNote({ text: "PRA is only contacted from the desktop app. Open Settings there.", error: true });
    setBusy("test");
    try {
      const r = await testPra();
      setNote({ text: `PRA's sandbox accepted a test invoice: ${r.invoiceNo}` });
    } catch (e) {
      setNote({ text: String(e), error: true });
    }
    setBusy(null);
  }

  async function retryWaiting() {
    if (!isTauri()) return setRetryNote({ text: "Invoices are sent from the desktop app that made the sale.", error: true });
    setBusy("retry");
    try {
      const r = await flushPra(true);
      const bad = r.results.filter((x) => !x.ok);
      setRetryNote({ text: `Sent ${r.results.length - bad.length}, failed ${bad.length}${bad.length ? `. Last error: ${bad[bad.length - 1].error}` : ""}`, error: bad.length > 0 });
    } catch (e) {
      setRetryNote({ text: String(e), error: true });
    }
    setBusy(null);
  }

  return (
    <div>
      <div className="flex items-center gap-3 mb-3">
        <Switch on={enabled} onChange={(v) => setDraft((d) => ({ ...d, enabled: v }))} title="PRA invoicing on this device" />
        <span className="text-sm font-semibold">PRA invoicing {enabled ? "on" : "off"}</span>
      </div>
      <div className="grid md:grid-cols-2 gap-3">
        <Field label="Environment">
          <select value={environment} onChange={(e) => setDraft((d) => ({ ...d, environment: e.target.value }))} className={field}>
            <option value="sandbox">Sandbox (testing)</option>
            <option value="production">Production (live)</option>
          </select>
        </Field>
        <Field label="PCT / HS code (8 digits)">
          <input value={pctCode} onChange={(e) => setDraft((d) => ({ ...d, pctCode: e.target.value.replace(/\D/g, "").slice(0, 8) }))} className={field} />
        </Field>
      </div>
      <p className="text-xs text-ink-faint mb-3">
        Enter this till&apos;s POS ID and token from the PRA portal, then press Save. All web browsers share one web till.
      </p>
      {till === undefined ? (
        <p className="text-xs text-ink-faint">Loading…</p>
      ) : till === null ? (
        note && <p className="text-xs text-crimson-400">{note.text}</p>
      ) : (
        <div className="rounded-xl border border-line bg-raised/40 p-3">
          <div className="mb-2 text-sm font-semibold">{till.label}</div>
          <div className="grid md:grid-cols-[1fr_1.4fr_auto] gap-2 items-end">
            <label className="text-xs text-ink-faint">
              POS ID
              <input value={posId ?? till.posId} onChange={(ev) => setPosId(ev.target.value.replace(/\D/g, "").slice(0, 15))} placeholder="e.g. 158123" inputMode="numeric" className={field + " mt-1"} />
            </label>
            <label className="text-xs text-ink-faint">
              Access token
              <input
                type="password"
                value={token}
                onChange={(ev) => setToken(ev.target.value)}
                placeholder={till.hasToken ? `Saved ${till.tokenHint} (type to replace)` : "Paste the token"}
                autoComplete="off"
                className={field + " mt-1"}
              />
            </label>
            <div className="flex gap-2">
              <button onClick={saveTill} disabled={busy !== null} className="rounded-lg bg-chili-500 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">
                {busy === "save" ? "Saving…" : "Save"}
              </button>
              <button
                onClick={testTill}
                disabled={busy !== null || environment !== "sandbox"}
                title={environment !== "sandbox" ? "Test invoices are only sent in Sandbox" : "Send one Rs 100 test invoice to PRA's sandbox"}
                className="rounded-lg border border-line bg-surface px-3 py-2 text-sm font-semibold disabled:opacity-50"
              >
                {busy === "test" ? "Sending…" : "Send test"}
              </button>
            </div>
          </div>
          {note && <p className={`mt-2 text-xs ${note.error ? "text-crimson-400" : "text-basil-400"}`}>{note.text}</p>}
        </div>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button onClick={retryWaiting} disabled={busy !== null} className="rounded-lg border border-line bg-surface px-3 py-2 text-sm font-semibold disabled:opacity-50">
          {busy === "retry" ? "Sending…" : "Send waiting invoices"}
        </button>
        <span className="text-xs text-ink-faint">Sends paid orders of the last 7 days that PRA has not confirmed yet (offline sales, or a failed attempt).</span>
        {retryNote && <span className={`text-xs ${retryNote.error ? "text-crimson-400" : "text-basil-400"}`}>{retryNote.text}</span>}
      </div>
    </div>
  );
}
