import { escapeHtml, printHtmlDocument } from "@/lib/print-html";

export type ReportColumn = {
  header: string;
  align?: "left" | "right";
  /** optional text colour (any CSS colour) for a cell */
  color?: (cell: string, row: string[]) => string | undefined;
  width?: string; // CSS width, e.g. "26%"
};
export type Report = {
  title: string;
  lines?: string[]; // grey lines under the title (period, filters, generated-at)
  summary?: { label: string; value: string; color?: string }[];
  columns: ReportColumn[];
  rows: string[][];
  note?: string;
};

/** Prints a table report on A4 (landscape): the print dialog opens - in the browser and in the desktop app - and the
 *  person can print or "Save as PDF" from there. The header row repeats on every page. */
export function printReport(r: Report): void {
  const e = escapeHtml;
  const cells = (row: string[]) =>
    r.columns
      .map((c, i) => {
        const color = c.color?.(row[i] ?? "", row);
        return `<td class="${c.align === "right" ? "r" : ""}"${color ? ` style="color:${color}"` : ""} dir="auto">${e(row[i] ?? "")}</td>`;
      })
      .join("");
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${e(r.title)}</title><style>
    @page { size: A4 landscape; margin: 12mm; }
    * { box-sizing: border-box; }
    body { margin: 0; font: 11px/1.4 "Segoe UI", Arial, "Noto Nastaliq Urdu", sans-serif; color: #111; }
    h1 { font-size: 20px; margin: 0 0 4px; }
    .lines { color: #666; font-size: 11px; margin-bottom: 10px; }
    .sum { display: flex; gap: 10px; margin-bottom: 12px; }
    .sum div { flex: 1; max-width: 220px; background: #f5f5f5; border-radius: 6px; padding: 8px 12px; }
    .sum small { display: block; color: #777; font-size: 9px; font-weight: bold; text-transform: uppercase; letter-spacing: .04em; }
    .sum b { font-size: 15px; }
    table { width: 100%; border-collapse: collapse; }
    thead { display: table-header-group; }
    th { background: #eee; color: #444; font-size: 10px; text-align: left; padding: 6px 8px; }
    td { padding: 5px 8px; border-bottom: 1px solid #ddd; vertical-align: top; }
    tr { page-break-inside: avoid; }
    .r { text-align: right; white-space: nowrap; } th.r { text-align: right; }
    .note { margin-top: 10px; color: #666; font-size: 10px; }
  </style></head><body>
    <h1>${e(r.title)}</h1>
    <div class="lines">${(r.lines ?? []).map(e).join("<br/>")}</div>
    ${r.summary?.length ? `<div class="sum">${r.summary.map((s) => `<div><small>${e(s.label)}</small><b${s.color ? ` style="color:${s.color}"` : ""}>${e(s.value)}</b></div>`).join("")}</div>` : ""}
    <table><thead><tr>${r.columns.map((c) => `<th class="${c.align === "right" ? "r" : ""}"${c.width ? ` style="width:${c.width}"` : ""}>${e(c.header)}</th>`).join("")}</tr></thead>
    <tbody>${r.rows.map((row) => `<tr>${cells(row)}</tr>`).join("") || `<tr><td colspan="${r.columns.length}" style="color:#888">No entries in this range.</td></tr>`}</tbody></table>
    ${r.note ? `<div class="note">${e(r.note)}</div>` : ""}
  </body></html>`;
  printHtmlDocument(html);
}
