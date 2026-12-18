"use client";
import type { ActiveOrder } from "./use-active-orders";

type Table = { id: string; number: string; seats: number };

/** Dine-in table picker for the orders-rail layout. Free tables select; a table with a live order opens it. */
export function TableStrip({
  tables,
  tableId,
  occupied,
  onPick,
  onOpenOrder,
}: {
  tables: Table[];
  tableId: string;
  occupied: Record<string, ActiveOrder>;
  onPick: (id: string) => void;
  onOpenOrder: (saleId: string) => void;
}) {
  if (tables.length === 0) return null;
  return (
    <div className="mb-4">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[11px] font-bold uppercase tracking-wide text-ink-faint">Tables</span>
        <span className="text-xs text-ink-faint">Amber = has a live order, tap to open it</span>
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(76px,1fr))] gap-2">
        {tables.map((t) => {
          const o = occupied[t.id];
          const selected = tableId === t.id;
          return (
            <button
              key={t.id}
              onClick={() => (o ? onOpenOrder(o.id) : onPick(t.id))}
              className={`flex h-14 flex-col items-center justify-center rounded-xl border text-sm font-semibold transition-colors ${
                selected
                  ? "border-chili-500 bg-chili-500 text-white"
                  : o
                    ? "border-turmeric-500 bg-raised text-turmeric-400"
                    : "border-line bg-surface text-ink-mid hover:border-chili-500/60"
              }`}
            >
              <span>T{t.number}</span>
              <span className="font-mono text-[11px] font-medium">{selected ? "Selected" : o ? `#${o.display_id ?? o.order_no}` : "Free"}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
