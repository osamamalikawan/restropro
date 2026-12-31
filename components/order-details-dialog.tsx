"use client";
import { useState } from "react";
import { Printer } from "lucide-react";
import { Modal, btnGhost, btnPrimary } from "@/components/ui/modal";
import { fmtDateTime, fmtMoney } from "@/lib/format";
import { noteForItem } from "@/lib/sales/item-name";
import { printSavedSale, type PrintableSale } from "@/lib/sale-print";
import { cancelledLabel } from "@/components/cancel-order-dialog";

export type DetailSale = PrintableSale & {
  id: string;
  status: "completed" | "unpaid" | "cancelled";
  kitchen_status?: string;
  created_at: string;
  cancelled_stage?: string | null;
  cancel_note?: string | null;
  cancelled_by_name?: string | null;
};

const TYPE_LABEL: Record<string, string> = { dine_in: "Dine in", takeaway: "Takeaway", delivery: "Delivery" };

function Line({ label, value, bold, danger }: { label: string; value: string; bold?: boolean; danger?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-4 text-sm ${bold ? "font-bold text-ink-strong" : "text-ink-mid"} ${danger ? "text-crimson-400" : ""}`}>
      <span>{label}</span>
      <span className="font-mono">{value}</span>
    </div>
  );
}

/** Everything about one order in a popup, with Print invoice (receipt printer in the desktop app, the print dialog on
 *  the web) and a kitchen slip. Used from the Sales and Unpaid orders tabs. */
export function OrderDetailsDialog({ sale, onClose }: { sale: DetailSale | null; onClose: () => void }) {
  const [busy, setBusy] = useState<"invoice" | "kitchen" | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function print(kind: "invoice" | "kitchen") {
    if (!sale) return;
    setBusy(kind);
    setMsg(null);
    try {
      await printSavedSale(sale, kind);
      setMsg({ ok: true, text: kind === "invoice" ? "Invoice sent to print." : "Kitchen slip sent to print." });
    } catch (e) {
      setMsg({ ok: false, text: `Couldn't print: ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setBusy(null);
    }
  }

  const paid = (sale?.sale_payments ?? []).reduce((t, p) => t + Number(p.amount), 0);
  const total = Number(sale?.total) || 0;
  const balance = Math.max(total - paid, 0);
  const notes = sale?.item_notes ?? [];

  return (
    <Modal
      open={!!sale}
      onClose={() => {
        setMsg(null);
        onClose();
      }}
      title={sale ? `Order #${sale.display_id ?? sale.order_no}` : "Order"}
      width="max-w-lg"
      footer={
        <>
          <button onClick={() => print("kitchen")} disabled={busy !== null} className={btnGhost}>
            {busy === "kitchen" ? "Printing…" : "Kitchen slip"}
          </button>
          <button onClick={() => print("invoice")} disabled={busy !== null} className={`${btnPrimary} inline-flex items-center gap-2`}>
            <Printer className="h-4 w-4" />
            {busy === "invoice" ? "Printing…" : "Print invoice"}
          </button>
        </>
      }
    >
      {sale && (
        <>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-mid">
            <span>{fmtDateTime(sale.created_at)}</span>
            <span>·</span>
            <span>
              {TYPE_LABEL[sale.order_type] ?? sale.order_type}
              {sale.tables?.number ? ` · Table ${sale.tables.number}` : ""}
            </span>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${sale.status === "cancelled" ? "bg-crimson-500/15 text-crimson-400" : sale.status === "unpaid" ? "bg-turmeric-500/15 text-turmeric-400" : "bg-basil-500/15 text-basil-400"}`}>
              {sale.status === "cancelled" ? cancelledLabel(sale.cancelled_stage) : sale.status === "unpaid" ? "Unpaid" : "Paid"}
            </span>
            {sale.kitchen_status && <span className="rounded-full bg-raised px-2 py-0.5 text-[11px] font-semibold">Kitchen: {sale.kitchen_status === "New" ? "Active" : sale.kitchen_status}</span>}
          </div>

          {sale.status === "cancelled" && (sale.cancel_note || sale.cancelled_by_name) && (
            <p className="rounded-lg border border-crimson-500/30 bg-crimson-500/10 px-3 py-2 text-xs text-crimson-400">
              {sale.cancelled_by_name && <>Cancelled by {sale.cancelled_by_name}. </>}
              {sale.cancel_note && <>Reason: {sale.cancel_note}</>}
            </p>
          )}

          {sale.customers?.name && (
            <div className="rounded-lg border border-line bg-raised px-3 py-2 text-sm">
              <div className="font-semibold text-ink-strong">{sale.customers.name}</div>
              {sale.customers.phone && <div className="text-xs text-ink-mid">{sale.customers.phone}</div>}
              {sale.order_type === "delivery" && sale.customers.address && <div className="mt-0.5 text-xs text-ink-mid">{sale.customers.address}</div>}
            </div>
          )}

          <div className="overflow-hidden rounded-lg border border-line">
            {sale.sale_items.map((i, k) => {
              const note = noteForItem(notes, i, sale.sale_items);
              return (
                <div key={k} className="flex items-start gap-3 border-b border-line px-3 py-2 text-sm last:border-0">
                  <span className="w-8 shrink-0 font-mono font-bold">{i.quantity}×</span>
                  <span className="min-w-0 flex-1">
                    <span dir="auto" className="block truncate text-ink-strong">{i.name}</span>
                    {note && <span className="block text-[11px] italic text-ink-faint">{note}</span>}
                  </span>
                  <span className="shrink-0 font-mono text-ink-mid">{fmtMoney(i.unit_price * i.quantity)}</span>
                </div>
              );
            })}
          </div>

          {sale.order_note && <p className="rounded-lg bg-raised px-3 py-2 text-xs text-ink-mid">Note: {sale.order_note}</p>}

          <div className="space-y-1">
            <Line label="Subtotal" value={fmtMoney(sale.subtotal ?? 0)} />
            {Number(sale.discount_amount) > 0 && <Line label="Discount" value={`- ${fmtMoney(sale.discount_amount ?? 0)}`} />}
            {Number(sale.delivery_charge) > 0 && <Line label="Delivery" value={fmtMoney(sale.delivery_charge ?? 0)} />}
            {Number(sale.service_charge) > 0 && <Line label="Service charge" value={fmtMoney(sale.service_charge ?? 0)} />}
            {Number(sale.tax) > 0 && <Line label="Tax" value={fmtMoney(sale.tax ?? 0)} />}
            {Number(sale.fbr_fee) > 0 && <Line label="Fee" value={fmtMoney(sale.fbr_fee ?? 0)} />}
            <div className="border-t border-line pt-1.5">
              <Line label="Total" value={fmtMoney(total)} bold />
            </div>
          </div>

          {(sale.sale_payments ?? []).length > 0 && (
            <div className="space-y-1 rounded-lg border border-line bg-raised px-3 py-2">
              {(sale.sale_payments ?? []).map((p, k) => (
                <Line key={k} label={p.method} value={fmtMoney(p.amount)} />
              ))}
              {sale.status === "unpaid" && balance > 0 && <Line label="Balance due" value={fmtMoney(balance)} bold danger />}
            </div>
          )}
          {sale.status === "unpaid" && (sale.sale_payments ?? []).length === 0 && <Line label="Balance due" value={fmtMoney(total)} bold danger />}

          {msg && <p className={`text-xs ${msg.ok ? "text-basil-400" : "text-crimson-400"}`}>{msg.text}</p>}
        </>
      )}
    </Modal>
  );
}
