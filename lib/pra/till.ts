import { NextResponse } from "next/server";
import { requireStaffSession } from "@/lib/auth/require-staff";
import { requireDevice } from "@/lib/auth/require-device";
import { hasModuleAccess } from "@/lib/permissions";

/** PRA settings are set on the device they belong to: the desktop app sends its device token with every request,
 *  a browser does not. So the server (not the page) decides which till a request is about:
 *  a desktop device -> that device's till, a browser -> the web till. */
export async function resolveTill(req: Request) {
  const session = await requireStaffSession();
  if (!session) return { error: NextResponse.json({ error: "Not signed in" }, { status: 401 }) } as const;
  if (!(await hasModuleAccess(session.restaurantId, session.role, "settings"))) {
    return { error: NextResponse.json({ error: "Not permitted to change settings" }, { status: 403 }) } as const;
  }
  let deviceId: string | null = null;
  if ((req.headers.get("authorization") ?? "").toLowerCase().startsWith("bearer ")) {
    const d = await requireDevice(req);
    if (!d.ok) return { error: NextResponse.json({ error: d.error }, { status: d.status }) } as const;
    deviceId = d.device.deviceId;
  }
  return { session, deviceId } as const;
}
