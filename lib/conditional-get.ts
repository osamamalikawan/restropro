/** A repeated GET that only transfers data when something changed, and never runs twice at once.
 *
 *  The server answers 304 when our ETag is still current; the caller then gets the last body again.
 *  The browser's HTTP cache is not used (no customer details are written to disk).
 *
 *  load()       - "I need data from after this moment" (after an action): if a request is already
 *                 out, exactly one more is made after it.
 *  load(false)  - a timer tick: if a request is already out, just share it. */
export type GetResult = { ok: boolean; status: number; data: any };

export function conditionalGet(url: string, timeoutMs = 15_000) {
  let etag: string | null = null;
  let last: any = null;
  let running: Promise<GetResult> | null = null;
  let queued: Promise<GetResult> | null = null;

  async function run(): Promise<GetResult> {
    const res = await fetch(url, {
      cache: "no-store",
      headers: etag ? { "if-none-match": etag } : undefined,
      signal: typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(timeoutMs) : undefined,
    });
    if (res.status === 304 && last !== null) return { ok: true, status: 200, data: last };
    if (!res.ok) return { ok: false, status: res.status, data: await res.json().catch(() => ({})) };
    // The ETag is remembered only together with a body that arrived whole and parsed: a reply cut
    // off half way throws here and leaves both as they were.
    const data = await res.json();
    last = data;
    etag = res.headers.get("etag");
    return { ok: true, status: res.status, data };
  }

  const start = () =>
    (running = run().finally(() => {
      running = null;
    }));

  return function load(fresh = true): Promise<GetResult> {
    // a queued follow-up is already on its way: it is newer than anything this caller could start
    if (!running) return queued ?? start();
    if (!fresh) return running;
    return (queued ??= running
      .catch(() => {})
      .then(() => {
        queued = null;
        return start();
      }));
  };
}
