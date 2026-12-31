"use client";
// Order panel of the "Quick sale" layout: one short column, pay chips and Kitchen / Print buttons (Enter = kitchen).
// It only draws; the cart, totals and saving live in pos-client.tsx, shared with the other two layouts.
import type { CSSProperties, ReactNode } from "react";
import { X } from "lucide-react";

type Type = "dine_in" | "takeaway" | "delivery";

export function QuickPanel(p: {
  open: boolean;
  onClose: () => void;
  width: number;
  resizeHandle: ReactNode;
  orderTypes: { id: Type; label: string; icon: string }[];
  orderType: Type;
  onOrderType: (t: Type) => void;
  tables: { id: string; number: string | number }[];
  tableId: string;
  onTable: (id: string) => void;
  customerLabel: string;
  customer: ReactNode;
  lines: ReactNode;
  more: ReactNode; // discount, split payment and the full bill
  total: string;
  methods: string[];
  method: string;
  unpaid: boolean;
  onPay: (method: string | null) => void; // null = pay later
  notice: ReactNode;
  error: string;
  editing: ReactNode; // save / cancel buttons while an existing order is being edited
  empty: boolean;
  busy: boolean;
  pending: "kitchen" | "print" | "save" | null;
  showKitchen: boolean;
  showInvoice: boolean;
  onClear: () => void;
  onHold: () => void;
  onKitchen: () => void;
  onPrint: () => void;
  onSave: () => void;
  spinner: ReactNode;
}) {
  const off = p.empty || p.busy;
  const chip = (on: boolean) =>
    `rounded-full border px-3 py-1.5 text-xs font-semibold ${on ? "border-chili-500 bg-chili-500/15 text-chili-400" : "border-line bg-raised text-ink-mid hover:border-chili-500/60"}`;
  const small = "rounded-xl border border-line bg-raised hover:bg-hover px-3 py-2 text-xs font-semibold disabled:opacity-40";
  const big = "inline-flex flex-1 items-center justify-center gap-2 rounded-xl py-4 text-base font-bold text-white disabled:opacity-40";

  return (
    <aside
      className={`flex flex-col border border-line bg-surface transition-[transform,visibility] duration-300
        fixed inset-x-0 bottom-0 z-40 max-h-[88dvh] rounded-t-2xl shadow-2xl
        md:relative md:z-auto md:m-0 md:max-h-none md:w-[var(--side-w)] md:shrink-0 md:translate-y-0 md:rounded-none md:border-y-0 md:border-r-0 md:shadow-none md:visible
        ${p.open ? "translate-y-0 max-md:visible" : "translate-y-full max-md:invisible max-md:[transition-delay:0s,.3s]"}`}
      style={{ "--side-w": `${p.width}px` } as CSSProperties}
    >
      {p.resizeHandle}
      <div className="rp-scroll min-h-0 flex-1 overflow-y-auto p-4">
        <div className="mb-3 flex items-center gap-2">
          <div className="grid flex-1 grid-cols-3 gap-2">
            {p.orderTypes.map((t) => (
              <button key={t.id} onClick={() => p.onOrderType(t.id)} className={`rounded-xl border py-2.5 text-sm font-semibold ${p.orderType === t.id ? "border-chili-500 bg-chili-500/15 text-chili-400" : "border-line bg-raised text-ink-mid"}`}>
                <span aria-hidden className="mr-1">{t.icon}</span>
                {t.label}
              </button>
            ))}
          </div>
          <button onClick={p.onClose} aria-label="Close order" className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-raised text-ink-mid md:hidden">
            <X size={16} />
          </button>
        </div>

        {p.orderType === "dine_in" && (
          <div className="mb-3 flex flex-wrap gap-1.5" role="group" aria-label="Table">
            {p.tables.map((t) => (
              <button key={t.id} onClick={() => p.onTable(t.id)} className={`min-w-10 rounded-lg border px-2.5 py-1.5 text-sm font-bold ${p.tableId === t.id ? "border-chili-500 bg-chili-500 text-white" : "border-line bg-raised"}`}>
                {t.number}
              </button>
            ))}
          </div>
        )}

        {p.notice}

        <details key={p.orderType === "delivery" ? "d" : "n"} open={p.orderType === "delivery"} className="mb-3 rounded-xl border border-line bg-raised/30 p-3">
          <summary className="cursor-pointer text-sm font-semibold">
            Customer <span className="font-normal text-ink-faint">{p.customerLabel}</span>
          </summary>
          <div className="mt-3">{p.customer}</div>
        </details>

        <div className="mb-3" data-quick-lines>{p.lines}</div>

        <details className="rounded-xl border border-line bg-raised/30 p-3">
          <summary className="cursor-pointer text-sm font-semibold">Discount, split payment &amp; bill details</summary>
          <p className="mt-2 text-xs text-ink-faint">Leave the amounts empty to take the whole total by the method chosen below.</p>
          <div className="mt-3">{p.more}</div>
        </details>
      </div>

      <div className="shrink-0 border-t border-line p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {p.error && <p className="mb-2 text-xs text-crimson-400">{p.error}</p>}
        <div className="mb-2 flex items-baseline justify-between">
          <span className="font-mono text-sm font-bold text-ink-mid">Total</span>
          <span className="font-mono text-2xl font-bold">Rs {p.total}</span>
        </div>
        {p.editing ? (
          p.editing
        ) : (
          <>
            <div className="mb-2 flex flex-wrap gap-1.5" role="group" aria-label="Payment">
              {p.methods.map((m) => (
                <button key={m} onClick={() => p.onPay(m)} aria-pressed={!p.unpaid && p.method === m} className={chip(!p.unpaid && p.method === m)}>
                  {m}
                </button>
              ))}
              <button onClick={() => p.onPay(null)} aria-pressed={p.unpaid} className={chip(p.unpaid)}>Unpaid</button>
            </div>
            <div className="mb-2 flex gap-2">
              {p.showKitchen && (
                <button onClick={p.onKitchen} disabled={off} title="Enter" className={`${big} bg-chili-500`}>
                  {p.pending === "kitchen" && p.spinner}
                  Kitchen
                </button>
              )}
              {p.showInvoice && (
                <button onClick={p.onPrint} disabled={off} className={`${big} bg-basil-500 hover:bg-basil-600`}>
                  {p.pending === "print" && p.spinner}
                  Print
                </button>
              )}
            </div>
            <div className="flex gap-2">
              <button onClick={p.onClear} disabled={off} className={small}>Clear</button>
              <button onClick={p.onHold} disabled={off} className={small}>Hold</button>
              <button onClick={p.onSave} disabled={off} className={`${small} flex-1`}>
                {p.pending === "save" ? "Saving…" : "Save without printing"}
              </button>
            </div>
            <p className="mt-1.5 text-[11px] text-ink-faint">
              {p.showKitchen && <>Kitchen = kitchen slip (Enter). </>}
              {p.showInvoice && <>Print = {p.showKitchen ? "kitchen slip + invoice" : "invoice"}.</>}
            </p>
          </>
        )}
      </div>
    </aside>
  );
}
