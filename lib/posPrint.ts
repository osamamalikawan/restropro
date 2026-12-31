// POS receipt / kitchen-slip builders (ASCII ESC/POS, with Urdu lines drawn as bitmaps) + the glue that sends them to the
// right printer role. Printer connections themselves are configured in Printer settings and
// stored per machine — see app/(restaurant)/printer-settings/printers.ts.

// NOTE: deliberately self-contained (same localStorage keys + Tauri commands as
// app/(restaurant)/printer-settings/printers.ts). The offline desktop build moves the whole
// app/(restaurant) folder away, so the POS must not import from it.
import { withDevice } from "@/lib/device-settings";
import { escapeHtml as esc2, printHtmlDocument, receiptPage } from "@/lib/print-html";
type PrinterConfig =
  | { mode: "none" }
  | { mode: "usb"; printerName: string }
  | { mode: "lan"; ip: string; port: number }
  | { mode: "serial"; port: string; baud: number };

const hasTauri = () => typeof window !== "undefined" && !!(window as any).__TAURI__;

function loadPrinterConfig(role: "receipt" | "kitchen"): PrinterConfig {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(`restropro.printer.${role}`) || "null");
    if (parsed?.mode === "usb" && typeof parsed.printerName === "string") return parsed;
    if (parsed?.mode === "lan" && typeof parsed.ip === "string") return { mode: "lan", ip: parsed.ip, port: Number(parsed.port) || 9100 };
    if (parsed?.mode === "serial" && typeof parsed.port === "string" && parsed.port) return { mode: "serial", port: parsed.port, baud: Number(parsed.baud) || 9600 };
  } catch {}
  return { mode: "none" };
}

async function printToRole(role: "receipt" | "kitchen", data: number[]): Promise<void> {
  const invoke = (window as any).__TAURI__?.core?.invoke;
  if (!invoke) throw new Error("Tauri bridge not found — open this in the desktop app.");
  const c = loadPrinterConfig(role);
  if (c.mode === "usb") await invoke("print_raw_windows", { printerName: c.printerName, data });
  else if (c.mode === "lan") await invoke("print_raw", { ip: c.ip, port: c.port, data });
  else if (c.mode === "serial") await invoke("print_raw_serial", { port: c.port, baud: c.baud, data });
  else throw new Error(`no ${role === "kitchen" ? "kitchen" : "receipt"} printer is set up (Printer settings)`);
}


export type SaveAction = "save" | "kitchen" | "invoice";

export type SaleSnapshot = {
  restaurantName: string;
  address: string;
  phone: string;
  header: string;
  footer: string;
  paper: string; // settings.paper_width, e.g. "80" or "58mm"
  cashier: string;
  orderTypeLabel: string; // e.g. "Dine in · Table 4", "Takeaway"
  customerName: string;
  customerPhone: string;
  items: { name: string; qty: number; price: number; note?: string; category?: string }[];
  /** order-level instructions typed in the checkout popup */
  orderNote?: string;
  /** delivery orders only: where it goes */
  deliveryAddress?: string;
  deliveryArea?: string;
  /** money taken off the items before tax (0 / absent when none) */
  discount?: number;
  subtotal: number;
  delivery: number;
  taxLabel: string; // e.g. "Cash tax (17%)"
  tax: number;
  fee: number; // extra fee (only on old orders)
  serviceCharge?: number; // dine-in service charge (0 / absent when none)
  serviceLabel?: string; // e.g. "Service charge (10%)"
  total: number;
  payments: { method: string; amount: number }[];
  /** Settings -> Receipt templates: "classic" | "modern" | "minimal" | "bold" (default classic). */
  template?: string;
  /** Settings -> POS controls: a separate kitchen slip (cut separately) for each menu category. */
  kitchenPerItem?: boolean;
  /** Settings -> POS controls -> kitchen slip design: "total" shows item amounts and the invoice total. */
  kitchenTemplate?: string;
  /** Logos printed on top of the invoice, side by side (filled in by printSale). */
  logos?: string[];
  logoRaster?: number[];
  /** PRA e-IMS block: the invoice number PRA gave this sale (null = not received yet) and a QR code to verify it.
   *  environment "sandbox" marks the receipt as a test. Only set when PRA invoicing is on. */
  pra?: { invoiceNo: string | null; environment?: string | null } | null;
};

import { praQrSvg, praQrUrl } from "@/lib/pra/qr";
import { PRA_LOGO } from "@/lib/pra/logo";

/** Printed as the last line of every invoice. */
export const DEVELOPER_CREDIT = "Developed by Osama Malik 03082877001";

const ESC = 0x1b;
const GS = 0x1d;
/** PRA block of the browser-print receipt: invoice number + QR (inline SVG). */
function praHtml(p: SaleSnapshot["pra"]): string {
  if (!p) return "";
  const test = p.environment === "sandbox" ? `<div class="c sm"><b>*** TEST INVOICE (SANDBOX) ***</b></div>` : "";
  if (!p.invoiceNo) return `<hr/><div class="c"><b>PRA Fiscal Invoice</b></div><div class="c sm">PRA invoice number: pending</div>${test}`;
  const no = p.invoiceNo.replace(/[^\w-]/g, "");
  return `<hr/><div class="c"><b>PRA Fiscal Invoice</b></div><div class="c sm">PRA Invoice #: ${no}</div><div class="c" style="margin:4px 0">${praQrSvg(p.invoiceNo, 2)}</div><div class="c sm">Scan to verify, or use the PRA Sahulat app</div>${test}`;
}

const money = (n: number) => n.toLocaleString("en-US");
const ascii = (s: string) => s.replace(/[^\x20-\x7e]/g, "?"); // thermal code pages choke on Unicode (₨, Urdu…)

/* ------------------------------------------------------------------------------------------
 * Urdu / Arabic-script support.
 * Thermal printers have no Urdu code page and cannot join Urdu letters, so any line that contains
 * Urdu is drawn on a canvas with a real font, converted to a 1-bit bitmap and sent as an ESC/POS
 * raster image (GS v 0). Lines without Urdu are still plain text, exactly as before.
 * ---------------------------------------------------------------------------------------- */
const URDU_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
export const hasUrdu = (s: string) => URDU_RE.test(s);

/** Printable width in dots: 80mm = 576, 58mm = 384. Lower the 576 (e.g. 512) if the right edge gets cut off. */
const dotsFor = (paper: string) => (/58/.test(paper) ? 384 : 576);

type Align = "left" | "center" | "right";

const URDU_FALLBACK = '"Noto Naskh Arabic", "Segoe UI", Tahoma, sans-serif';
function urduFontFamily(): string {
  try {
    const v = getComputedStyle(document.body).getPropertyValue("--font-urdu").trim(); // set by next/font in app/layout.tsx
    if (v) return `${v}, ${URDU_FALLBACK}`;
  } catch {}
  return URDU_FALLBACK;
}

/** Makes sure the Urdu font is downloaded before we draw with it (canvas never waits for fonts). */
async function ensureUrduFont(): Promise<void> {
  try {
    const fam = urduFontFamily();
    await Promise.race([
      Promise.all([document.fonts.load(`400 26px ${fam}`, "اب"), document.fonts.load(`700 26px ${fam}`, "اب")]),
      new Promise((r) => setTimeout(r, 2000)),
    ]);
  } catch {}
}

/**
 * Draws one printable row and returns the ESC/POS raster bytes (null if canvas is unavailable).
 *  - text: the Urdu (or mixed) text; it is wrapped by pixel width and drawn right-to-left.
 *  - qty:  optional "2 x" shown at the right edge, before the name (reads first in Urdu).
 *  - price: optional amount shown at the left edge of the last line.
 */
function renderRow(
  widthDots: number,
  px: number,
  bold: boolean,
  o: { text: string; align: Align; qty?: string; price?: string },
): number[] | null {
  try {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true } as any) as CanvasRenderingContext2D | null;
    if (!ctx) return null;
    const font = `${bold ? 700 : 400} ${px}px ${urduFontFamily()}`;
    ctx.font = font;
    const gap = Math.round(px * 0.5);
    ctx.direction = "ltr";
    const qtyW = o.qty ? Math.ceil(ctx.measureText(o.qty).width) + gap : 0;
    const priceW = o.price ? Math.ceil(ctx.measureText(o.price).width) + gap : 0;
    const maxW = Math.max(60, widthDots - qtyW - priceW);

    // wrap in logical (reading) order
    ctx.direction = "rtl";
    const lines: string[] = [];
    let cur = "";
    for (const w of o.text.trim().split(/\s+/)) {
      const t = cur ? `${cur} ${w}` : w;
      if (cur && ctx.measureText(t).width > maxW) {
        lines.push(cur);
        cur = w;
      } else cur = t;
    }
    if (cur) lines.push(cur);

    const lineH = Math.round(px * 1.7); // Urdu letters have tall marks above and below
    const H = lineH * lines.length + 6;
    canvas.width = widthDots; // resizing resets the context, so set everything again
    canvas.height = H;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, widthDots, H);
    ctx.fillStyle = "#000";
    ctx.font = font;
    ctx.textBaseline = "middle";
    ctx.textAlign = "right";

    lines.forEach((ln, i) => {
      const y = i * lineH + lineH / 2 + 3;
      ctx.direction = "rtl";
      const w = ctx.measureText(ln).width;
      const right = o.qty || o.price ? widthDots - 4 - qtyW : o.align === "center" ? (widthDots + w) / 2 : widthDots - 4;
      ctx.fillText(ln, right, y);
      ctx.direction = "ltr";
      if (i === 0 && o.qty) ctx.fillText(o.qty, widthDots - 4, y);
      if (i === lines.length - 1 && o.price) {
        ctx.textAlign = "left";
        ctx.fillText(o.price, 4, y);
        ctx.textAlign = "right";
      }
    });

    // 1-bit raster: GS v 0 m xL xH yL yH d...
    const data = ctx.getImageData(0, 0, widthDots, H).data;
    const bpr = Math.ceil(widthDots / 8);
    const out: number[] = [GS, 0x76, 0x30, 0x00, bpr & 0xff, bpr >> 8, H & 0xff, H >> 8];
    for (let y = 0; y < H; y++) {
      for (let bx = 0; bx < bpr; bx++) {
        let byte = 0;
        for (let bit = 0; bit < 8; bit++) {
          const x = bx * 8 + bit;
          if (x >= widthDots) continue;
          const i = (y * widthDots + x) * 4;
          const lum = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
          if (lum < 150) byte |= 0x80 >> bit;
        }
        out.push(byte);
      }
    }
    return out;
  } catch {
    return null;
  }
}

class Buf {
  bytes: number[] = [ESC, 0x40]; // initialise
  private al: Align = "left";
  private isBig = false;
  private isBold = false;
  constructor(public cols: number, public dots: number) {}
  private push(more: number[]) {
    for (let i = 0; i < more.length; i++) this.bytes.push(more[i]);
  }
  text(s: string) {
    for (const ch of ascii(s)) this.bytes.push(ch.charCodeAt(0));
    return this;
  }
  /** Native ESC/POS QR code (GS ( k), printed in the current alignment. size = module size in dots (1-8). */
  qr(data: string, size = 5) {
    const d = [...ascii(data)].map((c) => c.charCodeAt(0));
    const n = d.length + 3;
    this.push([GS, 0x28, 0x6b, 4, 0, 49, 65, 50, 0]); // model 2
    this.push([GS, 0x28, 0x6b, 3, 0, 49, 67, Math.max(1, Math.min(8, size))]); // module size
    this.push([GS, 0x28, 0x6b, 3, 0, 49, 69, 49]); // error correction M
    this.push([GS, 0x28, 0x6b, n & 255, n >> 8, 49, 80, 48, ...d]); // store the data
    this.push([GS, 0x28, 0x6b, 3, 0, 49, 81, 48]); // print it
    return this;
  }
  line(s = "") {
    if (hasUrdu(s)) {
      const img = renderRow(this.dots, this.isBig ? 40 : 26, this.isBold || this.isBig, { text: s, align: this.al });
      if (img) {
        this.push(img);
        return this;
      }
    }
    return this.text(s).raw(0x0a);
  }
  raw(...b: number[]) {
    this.bytes.push(...b);
    return this;
  }
  align(a: "left" | "center" | "right") {
    this.al = a;
    return this.raw(ESC, 0x61, a === "left" ? 0 : a === "center" ? 1 : 2);
  }
  bold(on: boolean) {
    this.isBold = on;
    return this.raw(ESC, 0x45, on ? 1 : 0);
  }
  reverse(on: boolean) {
    return this.raw(GS, 0x42, on ? 1 : 0);
  }
  size(big: boolean) {
    this.isBig = big;
    return this.raw(GS, 0x21, big ? 0x11 : 0x00);
  }
  rule(ch = "-") {
    return this.line(ch.repeat(this.cols));
  }
  /** Plain-text row: label on the left, amount on the right. */
  private rowText(left: string, right: string) {
    const l = ascii(left);
    const r = ascii(right);
    const space = Math.max(1, this.cols - l.length - r.length);
    return this.line(l.slice(0, Math.max(0, this.cols - r.length - 1)) + " ".repeat(space) + r);
  }
  row(left: string, right: string) {
    if (hasUrdu(left) || hasUrdu(right)) return this.itemRow("", left, right);
    return this.rowText(left, right);
  }
  /** Item line: "2 x" + name (Urdu drawn as a bitmap) + optional price. Falls back to ASCII text if drawing fails. */
  itemRow(qty: number | string, name: string, price: string) {
    const q = qty === "" ? "" : `${qty} x`;
    if (hasUrdu(name) || hasUrdu(price)) {
      const img = renderRow(this.dots, this.isBig ? 40 : 26, this.isBold || this.isBig, { text: name, align: "right", qty: q, price });
      if (img) {
        this.push(img);
        return this;
      }
    }
    return this.rowText(`${q} ${name}`.trim(), price);
  }
  cut() {
    return this.raw(0x0a, 0x0a, 0x0a, GS, 0x56, 0x00);
  }
}

/** Order-level instructions + delivery details, shared by the kitchen slip and the invoice. */
function printOrderExtras(b: Buf, s: SaleSnapshot, big: boolean) {
  if (s.deliveryArea || s.deliveryAddress) {
    b.bold(true).line("DELIVER TO").bold(false);
    if (s.deliveryAddress) for (const l of wrap(s.deliveryAddress, b.cols)) b.line(l);
    if (s.deliveryArea) b.line(`Area: ${s.deliveryArea}`);
  }
  if (s.orderNote) {
    b.bold(true).line("ORDER NOTE").bold(false);
    if (big) b.bold(true);
    for (const l of wrap(s.orderNote, b.cols)) b.line(l);
    if (big) b.bold(false);
  }
}

const colsFor = (paper: string) => (/58/.test(paper) ? 32 : 48);

function wrap(s: string, width: number): string[] {
  if (hasUrdu(s)) return [s]; // wrapped later by pixel width in renderRow
  const out: string[] = [];
  let cur = "";
  for (const word of ascii(s).split(" ")) {
    if ((cur + " " + word).trim().length > width) {
      if (cur) out.push(cur);
      cur = word;
    } else cur = (cur + " " + word).trim();
  }
  if (cur) out.push(cur);
  return out.length ? out : [""];
}

/** `label` replaces the "#order no" line (a held ticket has no order number yet: "Table 5", "Takeaway"). */
export function buildKitchenSlip(s: SaleSnapshot, orderNo: string | number, label?: string): number[] {
  if (!s.kitchenPerItem) return oneKitchenSlip(s, orderNo, label);
  // one complete slip (with its own cut) per category, sent to the printer as a single job
  return byCategory(s.items).flatMap(([category, items]) => oneKitchenSlip({ ...s, items }, orderNo, label, category));
}

/** The chosen design. The drawn one falls back to the plain ticket if the canvas is unavailable. */
function oneKitchenSlip(s: SaleSnapshot, orderNo: string | number, label?: string, category?: string): number[] {
  if (s.kitchenTemplate === "total") {
    const image = renderTotalSlip(s, orderNo, dotsFor(s.paper), label, category);
    if (image) {
      const b = new Buf(colsFor(s.paper), dotsFor(s.paper));
      for (const byte of image) b.bytes.push(byte);
      return b.cut().bytes;
    }
  }
  return kitchenTicket(s, orderNo, label, category);
}

// ---- "With total" kitchen slip: drawn as one bitmap, same design as Restro Pro Lite ----
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function slipDateTime(d = new Date()) {
  const date = `${String(d.getDate()).padStart(2, "0")}-${MONTHS[d.getMonth()]}-${String(d.getFullYear()).slice(2)}`;
  const h = d.getHours() % 12 || 12;
  const time = `${h}:${String(d.getMinutes()).padStart(2, "0")}${d.getHours() < 12 ? "AM" : "PM"}`;
  return { date, time };
}

/** Canvas -> ESC/POS raster, cut into strips so printers with a small buffer don't choke on a tall image. */
function canvasToRaster(canvas: HTMLCanvasElement, widthDots: number): number[] {
  const ctx = canvas.getContext("2d", { willReadFrequently: true } as any) as CanvasRenderingContext2D;
  const H = canvas.height;
  const data = ctx.getImageData(0, 0, widthDots, H).data;
  const bpr = Math.ceil(widthDots / 8);
  const out: number[] = [];
  for (let y0 = 0; y0 < H; y0 += 200) {
    const h = Math.min(200, H - y0);
    out.push(GS, 0x76, 0x30, 0x00, bpr & 0xff, bpr >> 8, h & 0xff, h >> 8);
    for (let y = y0; y < y0 + h; y++) {
      for (let bx = 0; bx < bpr; bx++) {
        let byte = 0;
        for (let bit = 0; bit < 8; bit++) {
          const x = bx * 8 + bit;
          if (x >= widthDots) continue;
          const i = (y * widthDots + x) * 4;
          const lum = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
          if (lum < 150) byte |= 0x80 >> bit;
        }
        out.push(byte);
      }
    }
  }
  return out;
}

function renderTotalSlip(s: SaleSnapshot, orderNo: string | number, W: number, label?: string, category?: string): number[] | null {
  try {
    const k = W / 576;
    const f = (n: number) => Math.max(1, Math.round(n * k));
    const LATIN = "Arial, Helvetica, sans-serif";
    const URDU = urduFontFamily();
    const fam = (t: string) => (hasUrdu(t) ? URDU : LATIN);
    const M = f(6); // outer margin
    const R = W - M;
    const qtyW = f(92);
    const amtW = f(132);
    const nameW = W - 2 * M - qtyW - amtW;
    const colQty = { l: R - qtyW, r: R };
    const colName = { l: R - qtyW - nameW, r: R - qtyW };
    const colAmt = { l: M, r: M + amtW };

    const probe = document.createElement("canvas").getContext("2d") as CanvasRenderingContext2D;
    const setFont = (c: CanvasRenderingContext2D, px: number, bold: boolean, family: string) => (c.font = `${bold ? 700 : 400} ${px}px ${family}`);
    /** Wraps in reading order by pixel width. */
    const wrapPx = (t: string, px: number, bold: boolean, maxW: number) => {
      setFont(probe, px, bold, fam(t));
      probe.direction = hasUrdu(t) ? "rtl" : "ltr";
      const lines: string[] = [];
      let cur = "";
      for (const w of t.trim().split(/\s+/)) {
        const tt = cur ? `${cur} ${w}` : w;
        if (cur && probe.measureText(tt).width > maxW) {
          lines.push(cur);
          cur = w;
        } else cur = tt;
      }
      if (cur) lines.push(cur);
      return lines.length ? lines : [""];
    };

    const items = s.items.map((it) => ({
      qty: it.qty,
      lines: [...wrapPx(it.name, f(30), true, nameW - f(16)), ...(it.note ? wrapPx(`>> ${it.note}`, f(30), true, nameW - f(16)) : [])],
      amount: money(Math.round(it.price * it.qty * 100) / 100),
    }));
    const nameLineH = f(46);
    const rowH = (n: number) => Math.max(f(54), n * nameLineH + f(10));
    const customer = (s.customerName || "").trim() || "Walking Customer";
    const extra: string[] = [];
    if (s.customerPhone) extra.push(s.customerPhone);
    if (s.deliveryAddress) extra.push(...wrapPx(s.deliveryAddress, f(22), false, W - 2 * M));
    if (s.deliveryArea) extra.push(s.deliveryArea);
    if (s.orderNote) extra.push(...wrapPx(`NOTE: ${s.orderNote}`, f(22), false, W - 2 * M));
    const totalQty = s.items.reduce((n, it) => n + it.qty, 0);

    // ---- vertical layout ----
    let y = 0;
    const Y: Record<string, number> = {};
    Y.band = y; y += f(60) + f(10);
    Y.box = y; y += f(70) + f(8);
    Y.cust = y; y += f(34) + extra.length * f(30) + f(6);
    Y.info = y; y += f(52) + f(10);
    Y.head = y; y += f(56);
    Y.rows = y; y += items.reduce((n, it) => n + rowH(it.lines.length), 0);
    Y.foot = y; y += f(50);
    Y.total = y; y += f(56) + (s.delivery > 0 ? f(40) : 0);
    Y.credit = y; y += f(50);
    const H = y + f(16);

    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d", { willReadFrequently: true } as any) as CanvasRenderingContext2D;
    if (!ctx) return null;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, W, H);
    ctx.textBaseline = "middle";
    const text = (t: string, x: number, cy: number, px: number, o: { bold?: boolean; align?: CanvasTextAlign; color?: string } = {}) => {
      setFont(ctx, px, o.bold ?? false, fam(t));
      ctx.direction = hasUrdu(t) ? "rtl" : "ltr";
      ctx.textAlign = o.align ?? "center";
      ctx.fillStyle = o.color ?? "#000";
      ctx.fillText(t, x, cy);
    };
    const invert = (x: number, top: number, w: number, h: number) => {
      ctx.fillStyle = "#000";
      ctx.fillRect(x, top, w, h);
    };

    // band
    invert(M, Y.band, W - 2 * M, f(60));
    text(category || "Kitchen Print", W / 2, Y.band + f(31), f(38), { bold: true, color: "#fff" });
    // boxed order type
    ctx.strokeStyle = "#000";
    ctx.lineWidth = Math.max(2, f(3));
    ctx.strokeRect(M + 1, Y.box + 1, W - 2 * M - 2, f(70) - 2);
    text(s.orderTypeLabel, W / 2, Y.box + f(36), f(40), { bold: true });
    // customer
    text(customer, W / 2, Y.cust + f(17), f(26), { bold: true });
    extra.forEach((l, i) => text(l, W / 2, Y.cust + f(34) + i * f(30) + f(14), f(22)));
    // order number (inverted), date, time
    const { date, time } = slipDateTime();
    const noStr = label || String(orderNo);
    setFont(ctx, f(32), true, LATIN);
    const noW = Math.min(W * 0.4, Math.ceil(ctx.measureText(noStr).width) + f(24));
    invert(M, Y.info, noW, f(52));
    text(noStr, M + noW / 2, Y.info + f(27), f(32), { bold: true, color: "#fff" });
    text(date, M + noW + (W - M - noW - M) * 0.32, Y.info + f(27), f(28), { bold: true });
    text(time, R, Y.info + f(27), f(26), { bold: true, align: "right" });

    // table frame + headers
    ctx.strokeStyle = "#000";
    ctx.lineWidth = Math.max(1, f(2));
    ctx.setLineDash([f(3), f(4)]);
    const tableTop = Y.head;
    const tableBottom = Y.foot;
    for (const x of [colAmt.r, colName.l]) {
      ctx.beginPath();
      ctx.moveTo(x, tableTop);
      ctx.lineTo(x, tableBottom);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(M, tableTop);
    ctx.lineTo(R, tableTop);
    ctx.moveTo(M, tableBottom);
    ctx.lineTo(R, tableBottom);
    ctx.moveTo(M, Y.rows);
    ctx.lineTo(R, Y.rows);
    ctx.stroke();
    ctx.setLineDash([]);
    const hy = tableTop + f(28);
    text("رقم", (colAmt.l + colAmt.r) / 2, hy, f(28), { bold: true });
    text("آئٹم نام", (colName.l + colName.r) / 2, hy, f(28), { bold: true });
    text("تعداد", (colQty.l + colQty.r) / 2, hy, f(28), { bold: true });

    // rows
    let ry = Y.rows;
    for (const it of items) {
      const h = rowH(it.lines.length);
      const cy = ry + h / 2;
      text(String(it.qty), (colQty.l + colQty.r) / 2, cy, f(36), { bold: true });
      const top = ry + (h - it.lines.length * nameLineH) / 2;
      it.lines.forEach((ln, i) => text(ln, colName.r - f(8), top + i * nameLineH + nameLineH / 2, f(30), { bold: true, align: "right" }));
      text(it.amount, (colAmt.l + colAmt.r) / 2, cy, f(28), { bold: true });
      ry += h;
    }

    // footer: cashier, total quantity
    const fy = Y.foot + f(26);
    text(ascii(s.cashier).toUpperCase(), M, fy, f(24), { align: "left" });
    text(String(totalQty), R - f(150), fy, f(32), { bold: true });
    text("کل تعداد", R, fy, f(28), { bold: true, align: "right" });

    // total amount (and delivery, when there is one)
    let ty = Y.total + f(28);
    if (s.delivery > 0) {
      text(money(s.delivery), M + f(10), ty, f(28), { align: "left" });
      text("ڈیلیوری", R, ty, f(28), { align: "right" });
      ty += f(40);
    }
    invert(M, ty - f(26), W - 2 * M, f(52));
    text(`Rs ${money(s.total || s.subtotal + s.delivery)}`, M + f(12), ty, f(34), { bold: true, align: "left", color: "#fff" });
    text("کل رقم", R - f(10), ty, f(32), { bold: true, align: "right", color: "#fff" });

    // credit line
    text(DEVELOPER_CREDIT, W / 2, Y.credit + f(24), f(16));

    return canvasToRaster(canvas, W);
  } catch {
    return null;
  }
}

function byCategory(items: SaleSnapshot["items"]): [string, SaleSnapshot["items"]][] {
  const groups = new Map<string, SaleSnapshot["items"]>();
  for (const it of items) {
    const key = it.category || "Other";
    groups.set(key, [...(groups.get(key) ?? []), it]);
  }
  return [...groups];
}

function kitchenTicket(s: SaleSnapshot, orderNo: string | number, label?: string, category?: string): number[] {
  const b = new Buf(colsFor(s.paper), dotsFor(s.paper));
  b.align("center").bold(true).size(true).line("KITCHEN").size(false).bold(false);
  b.bold(true).size(true).line(label || `#${orderNo}`).size(false).bold(false);
  b.line(s.orderTypeLabel).line(new Date().toLocaleString());
  if (category) b.bold(true).size(true).line(category).size(false).bold(false);
  b.align("left").rule();
  for (const it of s.items) {
    b.bold(true).size(true);
    if (hasUrdu(it.name)) b.itemRow(it.qty, it.name, "");
    else for (const l of wrap(`${it.qty} x ${it.name}`, Math.floor(b.cols / 2))) b.line(l);
    b.size(false);
    if (it.note) for (const l of wrap(`  >> ${it.note}`, b.cols)) b.line(l);
    b.bold(false);
  }
  b.rule();
  printOrderExtras(b, s, true);
  if (s.deliveryArea || s.deliveryAddress || s.orderNote) b.rule();
  if (s.customerName || s.customerPhone) b.line([s.customerName, s.customerPhone].filter(Boolean).join(" "));
  return b.cut().bytes;
}

/** Prints the invoice in the template picked in Settings -> Receipt templates. The four designs
 *  mirror the on-screen previews as far as a thermal printer allows: Classic (plain, dashed
 *  rules), Modern (header band + boxed total), Minimal (whitespace, no rules), Bold (all bold,
 *  big total). Everything else — items, tax, PRA block, payments — is the same in every design. */
export function buildInvoice(s: SaleSnapshot, orderNo: string | number): number[] {
  const t = s.template === "modern" || s.template === "minimal" || s.template === "bold" ? s.template : "classic";
  const b = new Buf(colsFor(s.paper), dotsFor(s.paper));
  const rule = (ch = "-") => (t === "minimal" ? b.line() : t === "modern" ? b.rule(ch === "-" ? "-" : ch) : b.rule(ch));

  // ---- header ----
  b.align("center");
  if (s.logoRaster) {
    for (const byte of s.logoRaster) b.bytes.push(byte);
    b.line();
  }
  if (t === "modern") {
    b.reverse(true).bold(true);
    for (const l of wrap(s.restaurantName, b.cols)) b.line(l.padStart(Math.floor((b.cols + l.length) / 2)).padEnd(b.cols));
    b.reverse(false).bold(false);
  } else {
    b.bold(true).size(t !== "minimal");
    for (const l of wrap(s.restaurantName, t === "minimal" ? b.cols : Math.floor(b.cols / 2))) b.line(l);
    b.size(false).bold(t === "bold");
  }
  if (s.address) b.line(s.address);
  if (s.phone) b.line(s.phone);
  if (s.header) b.line(s.header);
  b.align("left");
  if (t === "minimal") b.line();
  rule();

  // ---- order info ----
  b.bold(true).line(`Order #${orderNo}`).bold(false);
  b.line(new Date().toLocaleString());
  b.line(s.orderTypeLabel).line(`Cashier: ${s.cashier}`);
  if (s.customerName || s.customerPhone) b.line(`Customer: ${[s.customerName, s.customerPhone].filter(Boolean).join(" ")}`);
  printOrderExtras(b, s, false);
  rule();

  // ---- items ----
  b.bold(t === "bold");
  for (const it of s.items) {
    if (hasUrdu(it.name)) b.itemRow(it.qty, it.name, money(it.price * it.qty));
    else {
      const lines = wrap(`${it.qty} x ${it.name}`, b.cols - 12);
      lines.forEach((l, i) => (i === lines.length - 1 ? b.row(l, money(it.price * it.qty)) : b.line(l)));
    }
    if (it.note) for (const l of wrap(`  >> ${it.note}`, b.cols)) b.line(l);
  }
  b.bold(false);
  rule();

  // ---- totals ----
  b.row("Subtotal", money(s.subtotal));
  if ((s.discount ?? 0) > 0) b.row("Discount", `-${money(s.discount!)}`);
  if (s.delivery > 0) b.row("Delivery", money(s.delivery));
  if ((s.serviceCharge ?? 0) > 0) b.row(s.serviceLabel ?? "Service charge", money(s.serviceCharge!));
  if (s.tax > 0) b.row(s.taxLabel, money(s.tax));
  if (s.fee > 0) b.row("Fee", money(s.fee));
  if (t === "modern") b.rule("=");
  else rule();
  b.bold(true).size(t !== "minimal").row("TOTAL", `Rs ${money(s.total)}`).size(false).bold(false);
  if (t === "modern") b.rule("=");
  if (t === "bold") b.bold(true);
  const paid = s.payments.reduce((sum, p) => sum + p.amount, 0);
  for (const p of s.payments) b.row(p.method, money(p.amount));
  if (paid < s.total) b.bold(true).row("Balance due", money(s.total - paid)).bold(t === "bold");
  else if (paid > s.total) b.row("Change", money(paid - s.total));
  b.bold(false);

  // ---- PRA e-IMS block (Settings -> PRA invoicing): the real invoice number + a QR code to verify it ----
  if (s.pra) {
    rule();
    b.align("center").bold(true).line("PRA Fiscal Invoice").bold(false);
    if (s.pra.invoiceNo) {
      b.line(`PRA Invoice #: ${s.pra.invoiceNo}`).line();
      b.qr(praQrUrl(s.pra.invoiceNo), 5).line();
      b.line("Scan to verify, or use the PRA Sahulat app");
    } else {
      b.line("PRA invoice number: pending");
    }
    if (s.pra.environment === "sandbox") b.bold(true).line("*** TEST INVOICE (SANDBOX) ***").bold(false);
    b.align("left");
  }

  if (s.footer) {
    if (t === "minimal") b.line();
    else rule();
    b.align("center").line(s.footer);
  }
  b.align("center").line(DEVELOPER_CREDIT);
  return b.cut().bytes;
}

/** Sends the slip/invoice to the matching printer role. Throws a readable Error when it can't. */
const rs = (n: number | undefined) => `Rs ${Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

/** The invoice / kitchen slip as a receipt-width web page - what the browser's print dialog shows when there is no
 *  receipt printer attached (the web app). Urdu item names print as they appear on screen. */
export function saleHtml(action: Exclude<SaveAction, "save">, s: SaleSnapshot, orderNo: string | number, label?: string): string {
  const name = (t: string) => `<span dir="auto">${esc2(t)}</span>`;
  const when = new Date().toLocaleString();
  if (action === "kitchen") {
    const slip = (list: SaleSnapshot["items"], part = "") => {
      const items = list.map((i) => `<div class="it"><span class="q">${i.qty}x</span><span class="n b">${name(i.name)}</span>${s.kitchenTemplate === "total" ? `<span class="p">${esc2(rs(i.price * i.qty))}</span>` : ""}</div>${i.note ? `<div class="note">${esc2(i.note)}</div>` : ""}`).join("");
      return `<div class="big">${esc2(label || `#${orderNo}`)}</div><div class="c b">${esc2(s.orderTypeLabel)}</div><div class="c sm">${esc2(when)}</div>${part ? `<div class="big">${part}</div>` : ""}<hr/>${items}${s.orderNote ? `<hr/><div class="t b">NOTE: ${esc2(s.orderNote)}</div>` : ""}<hr/>${s.kitchenTemplate === "total" ? `<div class="r b"><span>TOTAL</span><span>${esc2(rs(s.total || s.subtotal + s.delivery))}</span></div><hr/>` : ""}`;
    };
    const groups = byCategory(s.items);
    const body = s.kitchenPerItem
      ? groups.map(([category, items], i) => `<div style="${i < groups.length - 1 ? "break-after:page;page-break-after:always" : ""}">${slip(items, esc2(category))}</div>`).join("")
      : slip(s.items);
    return receiptPage(s.paper, "Kitchen slip", body);
  }
  const row = (l: string, r: string, bold = false) => `<div class="r${bold ? " b" : ""}"><span>${esc2(l)}</span><span>${esc2(r)}</span></div>`;
  const items = s.items
    .map((i) => `<div class="it"><span class="q">${i.qty}x</span><span class="n">${name(i.name)}</span><span class="p">${esc2(rs(i.price * i.qty))}</span></div>${i.note ? `<div class="note">${esc2(i.note)}</div>` : ""}`)
    .join("");
  const head = [s.restaurantName ? `<div class="title">${esc2(s.restaurantName)}</div>` : "", s.address ? `<div class="c">${esc2(s.address)}</div>` : "", s.phone ? `<div class="c">${esc2(s.phone)}</div>` : "", s.header ? `<div class="c">${esc2(s.header)}</div>` : ""].join("");
  const logos = s.logos?.length ? `<div style="display:flex;justify-content:center;align-items:center;gap:8px;margin-bottom:4px">${s.logos.map((src) => `<img src="${src}" alt="" style="max-height:56px;max-width:48%"/>`).join("")}</div>` : "";
  const body = `${logos}${head}<hr/><div class="c b">INVOICE #${esc2(String(orderNo))}</div><div class="c sm">${esc2(when)}</div>
    ${row("Type", s.orderTypeLabel)}${s.cashier ? row("Cashier", s.cashier) : ""}${s.customerName ? row("Customer", s.customerName) : ""}${s.customerPhone ? row("Phone", s.customerPhone) : ""}
    ${s.deliveryArea ? row("Area", s.deliveryArea) : ""}${s.deliveryAddress ? `<div class="t">Address: ${esc2(s.deliveryAddress)}</div>` : ""}<hr/>${items}${s.orderNote ? `<div class="t">Note: ${esc2(s.orderNote)}</div>` : ""}<hr/>
    ${row("Subtotal", rs(s.subtotal))}${s.discount ? row("Discount", `- ${rs(s.discount)}`) : ""}${s.delivery ? row("Delivery", rs(s.delivery)) : ""}${s.serviceCharge ? row(s.serviceLabel || "Service charge", rs(s.serviceCharge)) : ""}${s.tax ? row(s.taxLabel || "Tax", rs(s.tax)) : ""}${s.fee ? row("FBR fee", rs(s.fee)) : ""}
    <hr/>${row("TOTAL", rs(s.total), true)}${s.payments.length ? `<hr/>${s.payments.map((p) => row(p.method, rs(p.amount))).join("")}` : ""}
    ${praHtml(s.pra)}${s.footer ? `<hr/><div class="c">${esc2(s.footer)}</div>` : ""}<div class="c sm">${DEVELOPER_CREDIT}</div>`;
  return receiptPage(s.paper, `Invoice ${orderNo}`, body);
}

/** Logos drawn side by side as one ESC/POS raster image (GS v 0). */
async function logoRaster(sources: string[], widthDots: number): Promise<number[] | undefined> {
  const images = await Promise.all(sources.map((src) => new Promise<HTMLImageElement | null>((done) => {
    const img = new Image();
    img.onload = () => done(img);
    img.onerror = () => done(null);
    img.src = src;
  })));
  const ok = images.filter((i): i is HTMLImageElement => !!i && i.width > 0);
  if (!ok.length) return undefined;
  const gap = 24;
  const slot = Math.floor((widthDots - gap * (ok.length - 1)) / ok.length);
  const sizes = ok.map((i) => {
    const k = Math.min(slot / i.width, 120 / i.height);
    return { w: Math.round(i.width * k), h: Math.round(i.height * k) };
  });
  const height = Math.max(...sizes.map((z) => z.h));
  const canvas = document.createElement("canvas");
  canvas.width = widthDots;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return undefined;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, widthDots, height);
  let x = Math.floor((widthDots - sizes.reduce((n, z) => n + z.w, 0) - gap * (ok.length - 1)) / 2);
  ok.forEach((img, i) => {
    ctx.drawImage(img, x, Math.floor((height - sizes[i].h) / 2), sizes[i].w, sizes[i].h);
    x += sizes[i].w + gap;
  });
  const data = ctx.getImageData(0, 0, widthDots, height).data;
  const bytesPerRow = Math.ceil(widthDots / 8);
  const out = [GS, 0x76, 0x30, 0, bytesPerRow & 255, bytesPerRow >> 8, height & 255, height >> 8];
  for (let y = 0; y < height; y++)
    for (let bx = 0; bx < bytesPerRow; bx++) {
      let byte = 0;
      for (let bit = 0; bit < 8; bit++) {
        const px = bx * 8 + bit;
        const i = (y * widthDots + px) * 4;
        if (px < widthDots && data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114 < 160) byte |= 0x80 >> bit;
      }
      out.push(byte);
    }
  return out;
}

/** Adds what only printing needs: the logos on an invoice, each item's category on a split kitchen slip.
 *  A slip or invoice still prints if this information can't be loaded. */
async function decorate(action: Exclude<SaveAction, "save">, s: SaleSnapshot): Promise<SaleSnapshot> {
  try {
    const { getSettings, getProducts } = await import("@/lib/posData");
    if (action === "kitchen") {
      if (!s.kitchenPerItem) return s;
      const categories = new Map<string, string>();
      for (const p of await getProducts()) {
        const c = Array.isArray(p.menu_categories) ? p.menu_categories[0] : p.menu_categories;
        if (!c?.name) continue;
        categories.set(String(p.name).trim().toLowerCase(), c.name);
        if (p.name_ur) categories.set(String(p.name_ur).trim().toLowerCase(), c.name_ur || c.name);
      }
      return { ...s, items: s.items.map((i) => ({ ...i, category: i.category ?? categories.get(i.name.trim().toLowerCase()) })) };
    }
    const own = (await getSettings()).settings?.receipt_logo as string | undefined;
    const logos = [own?.startsWith("data:image/") ? own : "", s.pra ? PRA_LOGO : ""].filter(Boolean);
    return logos.length ? { ...s, logos, logoRaster: hasTauri() ? await logoRaster(logos, dotsFor(s.paper)) : undefined } : s;
  } catch {
    return s;
  }
}

export async function printSale(action: Exclude<SaveAction, "save">, sale: SaleSnapshot, orderNo: string | number, label?: string) {
  const s = await decorate(action, { ...sale, kitchenTemplate: String((withDevice({}) as Record<string, unknown>).kitchen_slip_template ?? "standard") });
  if (!hasTauri()) {
    // web: no receipt printer to talk to - open the browser's print dialog with the same content
    printHtmlDocument(saleHtml(action, s, orderNo, label));
    return;
  }
  if (s.kitchenTemplate === "total" || hasUrdu(JSON.stringify({ ...s, logos: undefined, logoRaster: undefined }))) await ensureUrduFont(); // canvas needs the font loaded before it draws
  try {
    if (action === "kitchen") await printToRole("kitchen", buildKitchenSlip(s, orderNo, label));
    else await printToRole("receipt", buildInvoice(s, orderNo));
  } catch {
    printHtmlDocument(saleHtml(action, s, orderNo, label));
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Clock-out slip: the same figures as the "Clock out" popup, on the receipt printer.

export type ShiftSlip = {
  restaurantName: string;
  paper: string;
  employeeName: string;
  clockInAt: string; // ISO
  clockOutAt: string; // ISO
  durationText: string; // "8h 05m"
  orders: number;
  salesAmount: number;
  cash: number;
  otherTotal: number;
  other: { method: string; amount: number }[];
  unpaid: number;
  expenses: number;
};

const slipMoney = (n: number) => `Rs ${Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
const slipTime = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

export function buildShiftSlip(s: ShiftSlip): number[] {
  const b = new Buf(colsFor(s.paper), dotsFor(s.paper));
  b.align("center");
  if (s.restaurantName) {
    b.bold(true);
    for (const l of wrap(s.restaurantName, b.cols)) b.line(l);
    b.bold(false);
  }
  b.bold(true).size(true).line("CLOCK OUT").size(false).bold(false);
  b.line(s.employeeName || "");
  b.align("left").rule();
  b.row("Clock in", slipTime(s.clockInAt));
  b.row("Clock out", slipTime(s.clockOutAt));
  b.bold(true).row("Duration", s.durationText).bold(false);
  b.rule();
  b.row("Total sales", `${s.orders} order${s.orders === 1 ? "" : "s"}`);
  b.bold(true).row("Total sale amount", slipMoney(s.salesAmount)).bold(false);
  b.row("Cash", slipMoney(s.cash));
  b.row("Other accounts", slipMoney(s.otherTotal));
  for (const o of s.other) b.row(`  ${o.method}`, slipMoney(o.amount));
  if (s.unpaid > 0) b.row("Still unpaid", slipMoney(s.unpaid));
  b.row("Expenses", slipMoney(s.expenses));
  b.rule();
  b.align("center").line(`Printed ${new Date().toLocaleString()}`);
  b.align("left").line().line("Signature: ______________________");
  return b.cut().bytes;
}

/** Prints the clock-out summary on the receipt printer. Throws a readable Error when it can't. */
export async function printShiftSlip(s: ShiftSlip) {
  if (!hasTauri()) {
    // web: the browser's print dialog, same figures
    const rows: SlipRow[] = [
      { text: s.employeeName || "", center: true, bold: true },
      { rule: true },
      { left: "Clock in", right: slipTime(s.clockInAt) },
      { left: "Clock out", right: slipTime(s.clockOutAt) },
      { left: "Duration", right: s.durationText, bold: true },
      { rule: true },
      { left: "Total sales", right: `${s.orders} order${s.orders === 1 ? "" : "s"}` },
      { left: "Total sale amount", right: slipMoney(s.salesAmount), bold: true },
      { left: "Cash", right: slipMoney(s.cash) },
      { left: "Other accounts", right: slipMoney(s.otherTotal) },
      ...s.other.map((o) => ({ left: `  ${o.method}`, right: slipMoney(o.amount) })),
      ...(s.unpaid > 0 ? [{ left: "Still unpaid", right: slipMoney(s.unpaid) }] : []),
      { left: "Expenses", right: slipMoney(s.expenses) },
      { text: "" },
      { text: "Signature: ______________________" },
    ];
    await printSimpleSlip({ restaurantName: s.restaurantName, paper: s.paper, title: "CLOCK OUT", rows });
    return;
  }
  await printToRole("receipt", buildShiftSlip(s));
}

// ---------------------------------------------------------------------------------------------------------------------
// Simple bills / vouchers (supplier payment bill, expense voucher): a title, then rows. Desktop app -> receipt printer;
// in the browser -> the browser's print dialog with a receipt-width page (so "Save as PDF" works there too).

export type SlipRow = { left: string; right?: string; bold?: boolean } | { text: string; bold?: boolean; center?: boolean } | { rule: true };
export type SimpleSlip = { restaurantName?: string; paper: string; title: string; rows: SlipRow[] };

export function buildSimpleSlip(s: SimpleSlip): number[] {
  const b = new Buf(colsFor(s.paper), dotsFor(s.paper));
  b.align("center");
  if (s.restaurantName) {
    b.bold(true);
    for (const l of wrap(s.restaurantName, b.cols)) b.line(l);
    b.bold(false);
  }
  b.bold(true).size(true).line(s.title).size(false).bold(false);
  b.align("left").rule();
  for (const r of s.rows) {
    if ("rule" in r) b.rule();
    else if ("text" in r) {
      b.align(r.center ? "center" : "left").bold(!!r.bold);
      for (const l of r.text ? wrap(r.text, b.cols) : [""]) b.line(l);
      b.bold(false).align("left");
    } else {
      b.bold(!!r.bold).row(r.left, r.right ?? "").bold(false);
    }
  }
  b.rule();
  b.align("center").line(`Printed ${new Date().toLocaleString()}`).align("left").line();
  return b.cut().bytes;
}

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function printInBrowser(s: SimpleSlip) {
  const rows = s.rows
    .map((r) => {
      if ("rule" in r) return "<hr/>";
      if ("text" in r) return `<div class="t${r.center ? " c" : ""}${r.bold ? " b" : ""}">${r.text ? esc(r.text) : "&nbsp;"}</div>`;
      return `<div class="r${r.bold ? " b" : ""}"><span>${esc(r.left)}</span><span>${esc(r.right ?? "")}</span></div>`;
    })
    .join("");
  printHtmlDocument(
    receiptPage(
      s.paper,
      s.title,
      `${s.restaurantName ? `<div class="title">${esc(s.restaurantName)}</div>` : ""}<div class="title">${esc(s.title)}</div><hr/>${rows}<hr/><div class="c">Printed ${esc(new Date().toLocaleString())}</div>`
    )
  );
}

/** Prints a bill. Returns where it went: "printer" (receipt printer, desktop app) or "browser" (print dialog). */
export async function printSimpleSlip(s: SimpleSlip): Promise<"printer" | "browser"> {
  if (hasTauri()) {
    try {
      await printToRole("receipt", buildSimpleSlip(s));
      return "printer";
    } catch { /* no printer: fall through to the print dialog */ }
  }
  printInBrowser(s);
  return "browser";
}
