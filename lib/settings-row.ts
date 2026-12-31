import type { createAdminClient } from "@/lib/supabase/admin";
import { tryRpc } from "@/lib/supabase/rpc";

type Admin = ReturnType<typeof createAdminClient>;

/** The restaurant_settings row for server-side use, without the receipt logo (up to 200 KB of
 *  base64 that only the browser needs, through GET /api/settings). */
export async function readSettingsRow(admin: Admin, restaurantId: string): Promise<{ data: any }> {
  const r = await tryRpc<any>(admin, "rp_settings_lean", { p_restaurant_id: restaurantId });
  if (r.ok) return { data: r.data ?? null };
  const { data } = await admin.from("restaurant_settings").select("*").eq("restaurant_id", restaurantId).maybeSingle();
  return { data };
}
