"use client";
import { useEffect, useRef, useState } from "react";
import { Printer } from "lucide-react";
import { Panel, PanelHead, TableScroll, Th, Td, EmptyRow, searchInputCls } from "@/components/ui/panel";
import { DateRange, rangeToQuery } from "@/components/ui/date-range";
import { fmtMoney } from "@/lib/format";
import { fetchJson } from "@/lib/fetch-json";
import { printReport } from "@/lib/report-print";

type Row = { product_id: string | null; name: string; name_ur: string | null; quantity: number; amount: number };

const label = (r: Row) => (r.name_ur?.trim() && r.name_ur.trim() !== r.name ? `${r.name} (${r.name_ur.trim()})` : r.name);
const qty = (n: number) => Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 });
const when = (v: string) => new Date(v).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

export function ProductSalesSummary() {
  const [rows, setRows] = useState<Row[]>([]);
  const [search, setSearch] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const latest = useRef(0); // ignores a slow answer for an older date range

  useEffect(() => {
    const id = ++latest.current;
    setLoading(true);
    fetchJson<{ products: Row[] }>(`/api/reports/product-sales?${new URLSearchParams(rangeToQuery(from, to, true))}`).then((res) => {
      if (id !== latest.current) return;
      setError(res.ok ? "" : res.error);
      setRows(res.ok ? res.data?.products ?? [] : []);
      setLoading(false);
    });
  }, [from, to]);

  const q = search.trim().toLowerCase();
  const shown = q ? rows.filter((r) => label(r).toLowerCase().includes(q)) : rows;
  const totalQty = shown.reduce((s, r) => s + Number(r.quantity), 0);
  const totalAmount = shown.reduce((s, r) => s + Number(r.amount), 0);

  function print() {
    const period = from || to ? `Period: ${from ? when(from) : "the beginning"} to ${to ? when(to) : "now"}` : "Period: all dates";
    printReport({
      title: "Product Sale Summary",
      lines: [period, ...(q ? [`Search: "${q}"`] : []), `Printed: ${when(new Date().toISOString())}`],
      summary: [
        { label: "Quantity sold", value: qty(totalQty) },
        { label: "Total amount", value: fmtMoney(totalAmount) },
      ],
      columns: [
        { header: "Product", width: "60%" },
        { header: "Quantity sold", align: "right" },
        { header: "Total amount", align: "right" },
      ],
      rows: shown.map((r) => [label(r), qty(r.quantity), fmtMoney(r.amount)]),
    });
  }

  return (
    <Panel loading={loading}>
      <PanelHead title="Product Sale Summary" subtitle="Quantity and amount sold per menu product, before discount, tax and charges. Cancelled orders are not counted.">
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search product…" className={searchInputCls} />
        <button
          onClick={print}
          disabled={loading || shown.length === 0}
          className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-raised px-3 py-2 text-sm font-semibold text-ink-mid transition-colors hover:border-chili-500/60 hover:text-ink-strong disabled:opacity-50"
        >
          <Printer className="h-4 w-4" />
          Print / PDF
        </button>
      </PanelHead>
      <DateRange from={from} to={to} withTime shiftPreset onChange={(f, t) => { setFrom(f); setTo(t); }} />
      {error && <p className="mx-5 mt-4 rounded-lg border border-crimson-500/30 bg-crimson-500/10 px-3 py-2 text-xs text-crimson-400">Couldn&apos;t load product sales: {error}</p>}
      <TableScroll>
        <table className="w-full">
          <thead>
            <tr className="border-b border-line">
              <Th>Product</Th>
              <Th>Quantity sold</Th>
              <Th>Total amount</Th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.product_id ?? r.name} className="border-b border-line">
                <Td className="font-medium text-ink-strong"><bdi>{label(r)}</bdi></Td>
                <Td className="font-mono">{qty(r.quantity)}</Td>
                <Td className="font-mono">{fmtMoney(r.amount)}</Td>
              </tr>
            ))}
            {shown.length > 0 && (
              <tr className="bg-raised">
                <Td className="font-bold text-ink-strong">Total</Td>
                <Td className="font-mono font-bold">{qty(totalQty)}</Td>
                <Td className="font-mono font-bold">{fmtMoney(totalAmount)}</Td>
              </tr>
            )}
            {!loading && !error && shown.length === 0 && <EmptyRow colSpan={3} label="No products sold for this search or date range." />}
          </tbody>
        </table>
      </TableScroll>
    </Panel>
  );
}
