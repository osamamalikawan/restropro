"use client";
import { useCallback, useEffect, useState } from "react";

/** Which tab is open, kept in the address (?tab=...) so a refresh, a bookmark or a link from another page lands on the
 *  same tab. Returns null for the first instant (before the address has been read) so a page never flashes - or loads
 *  data for - the wrong tab. Other query parameters (e.g. ?itemId=) are left alone. */
export function useTabParam<T extends string>(allowed: readonly T[], fallback: T): [T | null, (t: T) => void] {
  const [tab, setTab] = useState<T | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("tab");
    setTab(q && (allowed as readonly string[]).includes(q) ? (q as T) : fallback);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const change = useCallback((t: T) => {
    setTab(t);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", t);
    window.history.replaceState(null, "", url);
  }, []);
  return [tab, change];
}

export type TabDef<T extends string> = { id: T; label: string };

/** The tab strip shown above a merged page. `className` can add outer padding to line up with the page below. */
export function TabBar<T extends string>({ tabs, value, onChange, bare = false, className = "" }: { tabs: TabDef<T>[]; value: T; onChange: (t: T) => void; bare?: boolean; className?: string }) {
  if (tabs.length < 2) return null; // a single tab needs no strip
  return (
    <div className={`flex flex-wrap gap-1.5 border-b border-line ${bare ? "mb-5" : "px-6 pt-5 md:px-8"} ${className}`} role="tablist">
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          aria-selected={value === t.id}
          onClick={() => onChange(t.id)}
          className={`-mb-px rounded-t-lg border border-b-0 px-4 py-2.5 text-sm font-semibold transition-colors ${
            value === t.id ? "border-line bg-canvas text-chili-500" : "border-transparent text-ink-mid hover:text-ink-strong"
          }`}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

/** Wrapper for the page under the tab strip: the merged pages each render their own full-height <main>, so its
 *  min-height is dropped here to avoid a double-height page. */
export function TabBody({ children }: { children: React.ReactNode }) {
  return <div className="bg-canvas [&>main]:min-h-0 [&>div>main]:min-h-0">{children}</div>;
}
