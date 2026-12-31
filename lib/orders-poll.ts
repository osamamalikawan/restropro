import { isTauri } from "@/lib/platform";

/** How often the kitchen screens ask for orders. 5 s unless NEXT_PUBLIC_ORDERS_POLL_MS says otherwise (3 - 15 s). */
export const ORDERS_POLL_MS = Math.min(Math.max(Number(process.env.NEXT_PUBLIC_ORDERS_POLL_MS) || 5000, 3000), 15_000);

/** The desktop app keeps a copy of whatever /api/sales returns for offline use, so it must keep
 *  receiving complete rows; browsers get the trimmed kitchen view. */
export const ordersUrl = () => (isTauri() ? "/api/sales?limit=60" : "/api/sales?view=kitchen&limit=60");
