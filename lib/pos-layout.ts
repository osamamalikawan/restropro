// Which POS screen this device uses. Stored per device (like the order panel width), so a till and a
// tablet on the same account can differ. Set from Settings -> POS controls, read by the POS.
export type PosLayout = "classic" | "rail";
const KEY = "rp_pos_layout";

export function getPosLayout(): PosLayout {
  try {
    return localStorage.getItem(KEY) === "rail" ? "rail" : "classic";
  } catch {
    return "classic";
  }
}

export function setPosLayout(v: PosLayout) {
  try {
    localStorage.setItem(KEY, v);
  } catch {
    /* private mode: the choice just won't be remembered */
  }
}
