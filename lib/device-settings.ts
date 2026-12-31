/** Settings that belong to THIS device only (saved in this browser / desktop app). Until one is changed here,
 *  the value already saved for the restaurant is used, so nothing changes on the day of the update. */
const KEY = "restropro.deviceSettings";
export const DEVICE_KEYS = [
  "pos_show_kitchen_print", "pos_show_print_invoice", "kitchen_slip_per_item", "kitchen_slip_template", "show_discount", "pos_price_editable",
  "pos_qty_editable", "pos_name_editable", "urdu_enabled", "receipt_template", "paper_width", "receipt_header", "receipt_footer",
];

function read(): Record<string, unknown> {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "{}") ?? {};
  } catch {
    return {};
  }
}

export const withDevice = <T,>(settings: T): T => ({ ...settings, ...read() }) as T;

export function setDeviceSetting(key: string, value: unknown) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...read(), [key]: value }));
  } catch { /* private mode */ }
}
