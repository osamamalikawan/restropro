/** Opens the print dialog for an HTML document - in the browser AND in the desktop app's webview.
 *  The page is loaded into a hidden iframe and that frame is printed, so there is no pop-up window to be blocked and
 *  nothing on screen changes. The iframe is removed once the dialog has been used. */
export function printHtmlDocument(html: string): void {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
  document.body.appendChild(frame);

  const win = frame.contentWindow;
  const doc = frame.contentDocument;
  if (!win || !doc) {
    frame.remove();
    throw new Error("could not open the print dialog");
  }
  doc.open();
  doc.write(html);
  doc.close();

  let done = false;
  const cleanup = () => {
    if (done) return;
    done = true;
    setTimeout(() => frame.remove(), 500);
  };
  win.addEventListener("afterprint", cleanup);
  setTimeout(() => {
    try {
      win.focus();
      win.print();
    } finally {
      setTimeout(cleanup, 60_000); // some webviews never fire afterprint
    }
  }, 300); // let the page lay out (and fonts load) first
}

export const escapeHtml = (t: string) => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** A receipt-width page (58 / 80 mm) around `body`. */
export function receiptPage(paper: string, title: string, body: string): string {
  const width = String(paper).startsWith("58") ? "58mm" : "80mm";
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>
    @page { size: ${width} auto; margin: 3mm; }
    * { box-sizing: border-box; }
    body { width: ${width}; margin: 0 auto; font: 12px/1.45 "Courier New", "Noto Nastaliq Urdu", monospace; color: #000; }
    .c { text-align: center; } .b { font-weight: bold; } .big { font-size: 22px; font-weight: bold; text-align: center; margin: 2px 0; }
    .title { text-align: center; font-weight: bold; font-size: 16px; margin: 2px 0; }
    hr { border: 0; border-top: 1px dashed #000; margin: 6px 0; }
    .r { display: flex; justify-content: space-between; gap: 8px; } .r > span:last-child { text-align: right; white-space: nowrap; }
    .it { display: flex; gap: 6px; margin: 2px 0; } .it .q { min-width: 26px; font-weight: bold; } .it .n { flex: 1; word-break: break-word; } .it .p { white-space: nowrap; text-align: right; }
    .note { padding-left: 32px; font-style: italic; } .t { word-break: break-word; } .sm { font-size: 10px; }
  </style></head><body>${body}</body></html>`;
}
