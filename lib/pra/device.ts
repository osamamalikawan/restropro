import type { SupabaseClient } from "@supabase/supabase-js";

/** A desktop till's own PRA on/off, environment and PCT code over the restaurant's (the web till's) values. */
export async function applyDevicePra<T>(admin: SupabaseClient, settings: T, deviceId: string | null | undefined): Promise<T> {
  if (!deviceId) return settings;
  const { data } = await admin.from("devices").select("*").eq("id", deviceId).maybeSingle();
  const own: Record<string, unknown> = {};
  for (const k of ["pra_enabled", "pra_environment", "pra_pct_code"]) if (data?.[k] != null) own[k] = data[k];
  return { ...settings, ...own } as T;
}
