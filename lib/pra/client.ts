import type { PraInvoice } from "./payload";

export type PraEnvironment = "sandbox" | "production";

// PRAL's cloud endpoints (technical specification v1.2, section 7.2.2).
const DEFAULT_URL: Record<PraEnvironment, string> = {
  sandbox: "https://ims.pral.com.pk/ims/sandbox/api/Live/PostData",
  production: "https://ims.pral.com.pk/ims/production/api/Live/PostData",
};
// The sandbox token printed in PRA's specification; production tokens are per POS ID (PRA portal -> POS Details).
const SANDBOX_TOKEN = "24d8fab3-f2e9-398f-ae17-b387125ec4a2";

/** PRA only accepts production posts from IP addresses it has whitelisted. Vercel's outgoing IPs are not fixed, so
 *  production can be pointed at a small forwarding server with a fixed IP: set PRA_URL_PRODUCTION (and PRA_URL_SANDBOX
 *  if wanted) in the environment. The request (JSON + Bearer token) is sent there unchanged. */
export function praUrl(env: PraEnvironment): string {
  const o = env === "production" ? process.env.PRA_URL_PRODUCTION : process.env.PRA_URL_SANDBOX;
  return o && o.startsWith("http") ? o : DEFAULT_URL[env];
}

export type PraResult = { ok: true; invoiceNumber: string; message: string } | { ok: false; error: string; retryable: boolean };

export async function postToPra(opts: { env: PraEnvironment; token: string | null | undefined; invoice: PraInvoice; timeoutMs?: number }): Promise<PraResult> {
  const token = (opts.token ?? "").trim() || (opts.env === "sandbox" ? SANDBOX_TOKEN : "");
  if (!token) return { ok: false, error: "No PRA access token is saved for this till", retryable: false };

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 15000);
  try {
    const res = await fetch(praUrl(opts.env), {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify(opts.invoice),
      signal: ctrl.signal,
      cache: "no-store",
    });
    const text = await res.text();
    let data: { InvoiceNumber?: string | number; Code?: string | number; Response?: string; Errors?: unknown } = {};
    try {
      data = JSON.parse(text);
    } catch {
      /* not JSON */
    }
    const code = String(data.Code ?? "");
    const number = data.InvoiceNumber != null ? String(data.InvoiceNumber) : "";
    if (res.ok && code === "100" && number) return { ok: true, invoiceNumber: number, message: String(data.Response ?? "") };

    const errs = Array.isArray(data.Errors) ? data.Errors.map((e) => (typeof e === "string" ? e : JSON.stringify(e))).join("; ") : data.Errors ? String(data.Errors) : "";
    const detail = [data.Response, errs].filter(Boolean).join(" - ") || text.slice(0, 200) || `HTTP ${res.status}`;
    // 4xx from PRA = something is wrong with this invoice or credentials: retrying the same thing will not help
    return { ok: false, error: `PRA said: ${detail}${code ? ` (code ${code})` : ""}`, retryable: res.status >= 500 };
  } catch (e) {
    const aborted = e instanceof Error && e.name === "AbortError";
    return { ok: false, error: aborted ? "PRA did not answer in time" : `Could not reach PRA: ${e instanceof Error ? `${e.message} (${(e.cause as { code?: string })?.code ?? "no code"})` : String(e)}`, retryable: true };
  } finally {
    clearTimeout(timer);
  }
}
