"use client";
import { useEffect, useState } from "react";
import type { ActiveOrder } from "./use-active-orders";

type Filter = "all" | ActiveOrder["order_type"];
const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "dine_in", label: "Dine In" },
  { id: "takeaway", label: "Take" },
  { id: "delivery", label: "Deliv" },
];
const TYPE_TAG: Record<ActiveOrder["order_type"], string> = { dine_in: "Dine in", takeaway: "Takeaway", delivery: "Delivery" };

// Timer colours: under 10 minutes is fine, 10 to 20 is getting long, over 20 is late.
const WARN_MIN = 10;
const LATE_MIN = 20;

function elapsed(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(sec).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function ActiveOrdersRail({
  orders,
  loaded,
  error,
  onOpen,
  onDone,
  onPrintInvoice,
}: {
  orders: ActiveOrder[];
  loaded: boolean;
  error: string;
  onOpen: (saleId: string) => void;
  onDone: (saleId: string) => void;
  /** Prints the customer invoice; resolves to an error message if it failed. Omit to hide the button. */
  onPrintInvoice?: (order: ActiveOrder) => Promise<string | null>;
}) {
  const [printingId, setPrintingId] = useState<string | null>(null);
  const [printError, setPrintError] = useState("");
  async function printInvoice(o: ActiveOrder) {
    if (!onPrintInvoice) return;
    setPrintError("");
    setPrintingId(o.id);
    const msg = await onPrintInvoice(o);
    setPrintingId(null);
    if (msg) setPrintError(msg);
  }
  const [filter, setFilter] = useState<Filter>("all");
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const list = orders.filter((o) => filter === "all" || o.order_type === filter);

  return (
    <section className="flex h-full w-full min-w-0 flex-col border-r border-line bg-surface" aria-label="Active orders">
      <div className="flex items-center justify-between px-4 pt-4">
        <h2 className="font-display text-lg font-semibold">Active orders</h2>
        <span className="font-mono text-xs font-semibold text-turmeric-400">{orders.length} live</span>
      </div>
      <div className="flex gap-1.5 px-4 pb-3 pt-3">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            onClick={() => setFilter(f.id)}
            className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
              filter === f.id ? "border-chili-500 bg-chili-500 text-white" : "border-line bg-raised text-ink-mid hover:border-chili-500/60"
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>
      {(error || printError) && (
        <p className="mx-4 mb-2 rounded-lg bg-crimson-500/10 px-3 py-2 text-xs text-crimson-400">{error || printError}</p>
      )}

      <div className="rp-scroll flex-1 min-h-0 space-y-3 overflow-y-auto px-4 pb-4">
        {!loaded ? (
          <p className="py-6 text-sm text-ink-faint">Loading orders…</p>
        ) : list.length === 0 ? (
          <p className="py-6 text-sm text-ink-faint">No active orders. New orders show up here as soon as they are saved.</p>
        ) : (
          list.map((o) => {
            const mins = (now - new Date(o.created_at).getTime()) / 60000;
            const late = mins >= LATE_MIN;
            const warn = mins >= WARN_MIN;
            const timerColor = late ? "text-crimson-400" : warn ? "text-turmeric-400" : "text-basil-400";
            const title =
              o.order_type === "dine_in"
                ? `Table ${o.tables?.number ?? "?"}`
                : o.customers?.name || TYPE_TAG[o.order_type];
            const items = o.sale_items.map((i) => `${i.quantity}× ${i.name}`).join(", ");
            return (
              <article
                key={o.id}
                tabIndex={0}
                aria-label={`Open order #${o.display_id ?? o.order_no}`}
                onClick={() => onOpen(o.id)}
                onKeyDown={(e) => {
                  if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                    e.preventDefault();
                    onOpen(o.id);
                  }
                }}
                className={`cursor-pointer space-y-2 rounded-xl border bg-raised p-3 outline-none transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-chili-500 ${
                  late ? "border-crimson-500/60 hover:border-crimson-500" : "border-line hover:border-chili-500/60"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] font-bold uppercase tracking-wide text-ink-faint">{TYPE_TAG[o.order_type]}</span>
                      {o.status === "unpaid" && (
                        <span className="rounded bg-turmeric-500/20 px-1.5 py-0.5 text-[10px] font-bold uppercase text-turmeric-400">Unpaid</span>
                      )}
                    </div>
                    <p className="mt-1 flex items-center gap-2">
                      <span className="rounded-md bg-chili-500/20 px-2 py-0.5 font-mono text-base font-extrabold text-chili-400">
                        #{o.display_id ?? o.order_no}
                      </span>
                      <span className="truncate font-semibold">{title}</span>
                    </p>
                  </div>
                  <span className={`font-mono text-lg font-semibold tabular-nums ${timerColor}`} aria-label="Time since the order was placed">
                    {elapsed(now - new Date(o.created_at).getTime())}
                  </span>
                </div>
                <p className="line-clamp-2 text-xs text-ink-mid">{items || "No items"}</p>
                <div className="flex gap-2">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onDone(o.id);
                    }}
                    className="flex-1 rounded-lg bg-basil-500 px-3 py-2.5 text-sm font-semibold text-white hover:bg-basil-600"
                  >
                    Mark done
                  </button>
                  {onPrintInvoice && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        printInvoice(o);
                      }}
                      disabled={printingId === o.id}
                      className="shrink-0 rounded-lg border border-line bg-surface px-3 py-2.5 text-sm font-semibold text-ink-mid hover:bg-hover disabled:opacity-50"
                    >
                      {printingId === o.id ? "Printing…" : "🧾 Invoice"}
                    </button>
                  )}
                </div>
              </article>
            );
          })
        )}
      </div>
    </section>
  );
}
