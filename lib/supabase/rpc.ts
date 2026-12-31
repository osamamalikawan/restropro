import type { createAdminClient } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof createAdminClient>;

// A function that isn't in the database yet (migration not run) is not asked for again for a few
// minutes, so the fallback doesn't cost an extra request (and an error log line) every time.
const RETRY_MS = 5 * 60_000;
const missing = new Map<string, number>();

/** Calls one of the optimisation functions. `ok: false` means: use the plain query instead. */
export async function tryRpc<T>(admin: Admin, fn: string, args: Record<string, unknown>): Promise<{ ok: true; data: T } | { ok: false }> {
  const at = missing.get(fn);
  if (at && Date.now() - at < RETRY_MS) return { ok: false };
  const { data, error } = await admin.rpc(fn, args);
  if (!error) return { ok: true, data: data as T };
  if (error.code === "PGRST202" || error.code === "42883") missing.set(fn, Date.now());
  else console.error(`${fn} failed, using the plain query`, error.message);
  return { ok: false };
}
