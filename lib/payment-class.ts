/** Telling payment methods apart by their (free text) name. */
export const WALLET = /jazz|easy\s?paisa|nayapay|sadapay|upaisa|raast|qr|wallet|1link|sada\s?pay/i;
export const CARD = /card|visa|master|debit|credit|pos\s?machine|swipe|hbl|ubl|meezan|bank\s?card/i;

/** True for real cash. Mobile wallets are not cash even when the name says so: "JazzCash" contains the
 *  word cash, but it is a wallet payment (it used to be taxed at the cash rate and counted in the drawer). */
export function isCashMethod(name: string): boolean {
  const n = (name || "").trim();
  if (WALLET.test(n)) return false;
  return /\bcash\b/i.test(n);
}
