/** Does the caller's If-None-Match name this ETag? A proxy may mark ours weak (W/"...") when it compresses. */
export function etagMatches(header: string | null, etag: string): boolean {
  return !!header && header.split(",").some((t) => t.trim().replace(/^W\//, "") === etag);
}
