import { invoke } from "@tauri-apps/api/core";

export type PraSend = { usin: string; ok: boolean; invoiceNo?: string; error?: string };
export type PraFlush = { enabled: boolean; environment: string; results: PraSend[] };

/** Sends this till's waiting invoices to PRA (Rust does the network work). */
export const flushPra = (retryFailed = false) => invoke<PraFlush>("pra_flush", { retryFailed });
export const testPra = () => invoke<{ invoiceNo: string }>("pra_test");

/** Right after checkout: wait briefly for the sale to upload, send it, and return its PRA number for the receipt.
 *  Returns nothing if PRA is off, offline or slow; the background sender picks it up later. */
export async function praNumberFor(usin: string): Promise<PraSend | null> {
  const until = Date.now() + 10_000;
  try {
    while (Date.now() < until) {
      const r = await flushPra();
      const mine = r.results.find((x) => x.usin === usin);
      if (mine) return mine;
      if (r.enabled !== true) return null;
      await new Promise((done) => setTimeout(done, 1200));
    }
  } catch {
    /* no connection */
  }
  return null;
}
