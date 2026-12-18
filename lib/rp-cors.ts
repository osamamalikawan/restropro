// The RestroPro client app's own pages (launcher, connection window) call a few of the server's routes from a different origin
// (http://tauri.localhost on Windows). Browsers only let a page read such a reply when the server allows that origin, so these
// routes answer with CORS headers, for the client app's origins only.
const ALLOWED = [/^https?:\/\/tauri\.localhost$/, /^tauri:\/\/localhost$/, /^https?:\/\/restropro\.localhost$/, /^restropro:\/\/localhost$/];

export function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") ?? "";
  if (!ALLOWED.some((re) => re.test(origin))) return { Vary: "Origin" };
  const h: Record<string, string> = {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
  if (req.headers.get("access-control-request-private-network") === "true") h["Access-Control-Allow-Private-Network"] = "true";
  return h;
}

/** Answer to the browser's "may I?" request that comes before a POST with a JSON body. */
export function preflight(req: Request): Response {
  return new Response(null, { status: 204, headers: corsHeaders(req) });
}
