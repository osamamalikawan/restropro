"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** For routes that moved into a tab of another page (e.g. /unpaid-orders -> /sales?tab=unpaid): old bookmarks and links
 *  keep working. Used by the desktop build, where the server-side redirect() isn't available. */
export function RedirectTo({ href }: { href: string }) {
  const router = useRouter();
  useEffect(() => {
    router.replace(href);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}
