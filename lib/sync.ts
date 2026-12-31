"use client";
import {
  localGetAll,
  localPutMany,
  localReplaceAll,
  enqueueOutbox,
  readOutbox,
  clearOutboxEntry,
} from "@/lib/offline-db";

/**
 * Reference sync engine, demonstrated on `employees`. Read path: instant local read,
 * then background pull + patch. Write path: optimistic local write, queued outbox,
 * flushed to the server in the background (and retried on reconnect).
 *
 * IMPORTANT: `employees` (and any other staff-authenticated tenant data) is intentionally
 * NOT queryable directly from the browser's Supabase client — its RLS policy only allows
 * Super Admin access (see ARCHITECTURE.md and supabase/migrations/0001_init.sql). Staff PIN
 * sessions are our own HMAC-signed cookie, not a Supabase Auth session, so a direct browser
 * query would silently return zero rows under RLS rather than erroring. Both the pull and
 * push paths below go through Next.js API routes (/api/employees) that verify the signed
 * cookie server-side and use the service-role client — never straight to Supabase.
 *
 * To port another module (inventory, sales, ...): add its name to SYNCABLE_STORES in
 * lib/offline-db.ts, add its own /api/<module> route following app/api/employees/route.ts,
 * and add a matching branch in pullAndCache()/flushOutbox() below.
 */

export async function readFast<T>(store: "employees" | "products", restaurantId: string): Promise<T[]> {
  return localGetAll<T>(store, restaurantId);
}

const listeners = new Map<string, Set<() => void>>();

/** Called after the local copy was rewritten with new server data, so an open screen can re-read it. */
export function onLocalChange(store: "employees" | "products", restaurantId: string, listener: () => void) {
  const key = `${store}:${restaurantId}`;
  const set = listeners.get(key) ?? new Set();
  listeners.set(key, set.add(listener));
  return () => void set.delete(listener);
}

const etags = new Map<string, string>(); // what this page already has in its local database
const pulling = new Map<string, Promise<void>>();

export function pullAndCache(store: "employees" | "products", restaurantId: string): Promise<void> {
  const key = `${store}:${restaurantId}`;
  let p = pulling.get(key);
  if (!p) {
    p = pull(store, restaurantId, key).finally(() => pulling.delete(key));
    pulling.set(key, p);
  }
  return p;
}

async function pull(store: "employees" | "products", restaurantId: string, key: string): Promise<void> {
  try {
    const res = await fetch(`/api/${store}`, {
      credentials: "include",
      cache: "no-store",
      headers: { "if-none-match": etags.get(key) ?? '"none"' },
    });
    if (res.status === 304) return; // unchanged: the local copy is current
    if (!res.ok) return; // offline, or session no longer valid — local cache stays as-is
    const json = await res.json();
    const rows = json[store];
    if (!Array.isArray(rows)) return;
    // /api/products is the whole menu, so what it no longer lists is removed here too
    let complete = true;
    if (store === "products") complete = await localReplaceAll(store, restaurantId, rows);
    else await localPutMany(store, rows);
    // remember the version only once every row is safely stored
    const etag = res.headers.get("etag");
    if (etag && complete) etags.set(key, etag);
    else etags.delete(key);
    listeners.get(key)?.forEach((l) => l());
  } catch {
    // offline — local cache (already rendered) is the fallback, nothing else to do here
  }
}

export async function writeOptimistic(
  store: "employees" | "products",
  op: "insert" | "update" | "delete",
  row: any
): Promise<void> {
  const { localPut } = await import("@/lib/offline-db");
  await localPut(store, { ...row, updated_at: new Date().toISOString() });
  await enqueueOutbox({ store, op, row });
  flushOutbox(); // fire-and-forget; safe to call opportunistically
}

let flushRun: Promise<void> | null = null;
let flushAgain = false;

/** Upload queued offline changes. There is one upload at a time, shared by every caller and (with
 *  Web Locks) every tab of this browser; callers wait until it is finished. What fails stays queued
 *  and is tried again by the next call. */
export function flushOutbox(): Promise<void> {
  flushAgain = true; // something may have been queued after a running upload read the outbox
  return (flushRun ??= (async () => {
    while (flushAgain) {
      flushAgain = false;
      const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
      if (locks) await locks.request("restropro-outbox", uploadOutbox);
      else await uploadOutbox();
    }
  })().finally(() => {
    flushRun = null;
  }));
}

async function uploadOutbox(): Promise<void> {
  for (const entry of await readOutbox()) {
    try {
      const res = await fetch(`/api/${entry.store}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ op: entry.op, row: entry.row }),
      });
      if (!res.ok) break; // stop on first failure (likely offline/expired session), retry next flush
      await clearOutboxEntry(entry.outboxId);
    } catch {
      break;
    }
  }
}

const loops = new Map<string, { users: number; stop: () => void }>();

/** Retries the outbox on reconnect and refreshes the local copy every 30 s. There is one loop per
 *  store and restaurant however many callers there are; it ends when the last one stops. A hidden
 *  tab still sends its outbox but does not download until it is looked at again.
 *  (No Supabase Realtime subscription here — Realtime respects the same RLS as normal queries, so it
 *  would be silently empty for staff-only tables.) */
export function startBackgroundSync(store: "employees" | "products", restaurantId: string) {
  const key = `${store}:${restaurantId}`;
  let loop = loops.get(key);
  if (!loop) {
    const run = async () => {
      await flushOutbox(); // first, so the download includes our own changes
      if (!document.hidden && navigator.onLine !== false) await pullAndCache(store, restaurantId);
    };
    const tick = () => void run().catch(() => {});
    const onVisible = () => {
      if (!document.hidden) tick();
    };
    const interval = setInterval(tick, 30_000);
    window.addEventListener("online", tick);
    document.addEventListener("visibilitychange", onVisible);
    loop = {
      users: 0,
      stop: () => {
        clearInterval(interval);
        window.removeEventListener("online", tick);
        document.removeEventListener("visibilitychange", onVisible);
      },
    };
    loops.set(key, loop);
  }
  const current = loop;
  current.users += 1;

  let released = false;
  return () => {
    if (released) return;
    released = true;
    current.users -= 1;
    if (current.users === 0) {
      current.stop();
      loops.delete(key);
    }
  };
}
