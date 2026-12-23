/** How a payment method name (free text in Restro Pro) maps onto PRA.
 *  PaymentMode: 1 Cash, 2 Card, 3 Gift Voucher, 4 Loyalty Card, 5 Mixed, 6 Cheque.
 *  Tax: Punjab charges the lower "digital" rate on cards, mobile wallets and QR payments, and the
 *  higher rate on everything else (cash, cheque, bank transfer ...). */
export type PraPaymentMode = 1 | 2 | 3 | 4 | 5 | 6;

import { CARD, WALLET, isCashMethod } from "@/lib/payment-class";

export function praModeOfMethod(name: string): PraPaymentMode {
  const n = (name || "").trim();
  // wallets and cards first: "JazzCash" contains the word cash but is not cash
  if (WALLET.test(n) || CARD.test(n)) return 2;
  if (isCashMethod(n)) return 1;
  if (/gift|voucher/i.test(n)) return 3;
  if (/loyal|points?|reward/i.test(n)) return 4;
  if (/che(que|ck)|bank|transfer|iban|online/i.test(n)) return 6;
  return 1;
}

/** Card, wallet and QR payments get the digital rate. Bank transfer / cheque / cash do not. */
export function isDigitalMethod(name: string): boolean {
  const n = (name || "").trim();
  return WALLET.test(n) || CARD.test(n);
}

export function praPaymentMode(payments: { method: string; amount: number }[]): PraPaymentMode {
  const modes = new Set(payments.filter((p) => Number(p.amount) > 0).map((p) => praModeOfMethod(p.method)));
  if (modes.size === 0) return 1;
  if (modes.size > 1) return 5;
  return [...modes][0];
}

/** Cash or digital rate for a sale. `legacy` is the old single tax rate. */
export function praTaxPct(method: string, st: { cash_tax_rate?: unknown; card_tax_rate?: unknown; tax_rate?: unknown } | null | undefined): number {
  const legacy = st?.tax_rate != null ? Number(st.tax_rate) : 5;
  return isDigitalMethod(method)
    ? st?.card_tax_rate != null ? Number(st.card_tax_rate) : legacy
    : st?.cash_tax_rate != null ? Number(st.cash_tax_rate) : legacy;
}
