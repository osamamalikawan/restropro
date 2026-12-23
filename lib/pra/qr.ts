import qrcode from "qrcode-generator";

/** Where a customer can check a PRA invoice (PRA FAQ: invoice verification URL with ?PRAInvNo=). */
export function praQrUrl(invoiceNo: string): string {
  return `https://reg.pra.punjab.gov.pk/IMSFiscalReport/SearchPOSInvoice_Report.aspx?PRAInvNo=${encodeURIComponent(invoiceNo)}`;
}

/** The QR code as an inline SVG string (for browser/HTML receipts). */
export function praQrSvg(invoiceNo: string, cell = 3): string {
  const qr = qrcode(0, "M");
  qr.addData(praQrUrl(invoiceNo));
  qr.make();
  return qr.createSvgTag({ cellSize: cell, margin: 0, scalable: false });
}
