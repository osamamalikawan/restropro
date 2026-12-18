import { NextResponse } from "next/server";
import { corsHeaders, preflight } from "@/lib/rp-cors";

export const dynamic = "force-dynamic";

/** "Is this a RestroPro server?" The Windows/Android apps call this before they accept a server address.
 *  No login needed and nothing secret in the answer. */
export async function GET(req: Request) {
  return NextResponse.json(
    { ok: true, app: "restropro", edition: process.env.RP_EDITION || "full", local: !!process.env.RP_POSTGREST_URL },
    { headers: corsHeaders(req) },
  );
}

export function OPTIONS(req: Request) {
  return preflight(req);
}
