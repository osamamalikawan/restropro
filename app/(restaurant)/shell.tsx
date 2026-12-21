"use client";
import { SessionHeartbeat } from "@/components/session-heartbeat";
import { NewOrderAlert } from "@/components/new-order-alert";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { ShellControlsContext } from "./shell-controls";
import { Sidebar } from "./sidebar";
import { Topbar } from "./topbar";
import type { Role } from "./nav-config";

export function DashboardShell({
  role,
  restaurantName,
  employeeName,
  employeeId,
  subStatus,
  modulePerms,
  shiftLabel,
  headerExtra,
  children,
}: {
  role: Role;
  restaurantName: string;
  employeeName: string;
  employeeId: string;
  subStatus: string;
  modulePerms: Record<string, boolean>;
  shiftLabel: string | null;
  /** extra content for the header (the desktop app puts its sync status here) */
  headerExtra?: React.ReactNode;
  children: React.ReactNode;
}) {
  // One boolean, same as the prototype's toggleSidebar(): false = the natural desktop
  // state (sidebar visible) which also happens to be the natural mobile state (drawer
  // closed); true flips both at once — collapses the sidebar on desktop, opens the
  // off-canvas drawer on mobile. See sidebar.tsx for how each breakpoint reads it.
  const [navToggled, setNavToggled] = useState(false);
  // Top bar hidden from the POS search row; remembered on this device. It only applies to the POS,
  // so every other page always has its top bar.
  const onPos = usePathname()?.startsWith("/pos") ?? false;
  const [hideTop, setHideTop] = useState(false);
  useEffect(() => {
    try {
      setHideTop(localStorage.getItem("rp_pos_hide_top") === "1");
    } catch {}
  }, []);
  const topHidden = onPos && hideTop;
  const toggleSidebar = () => setNavToggled((v) => !v);
  const toggleTop = () => {
    setHideTop(!hideTop);
    try {
      localStorage.setItem("rp_pos_hide_top", hideTop ? "0" : "1");
    } catch {}
  };

  return (
    <div className="h-dvh overflow-hidden bg-canvas text-ink-strong flex">
      <SessionHeartbeat />
      <NewOrderAlert />
      <Sidebar
        role={role}
        restaurantName={restaurantName}
        modulePerms={modulePerms}
        shiftLabel={shiftLabel}
        navToggled={navToggled}
        onNavigate={() => setNavToggled(false)}
      />
      {/* Mobile-only backdrop so tapping outside the open drawer closes it */}
      {navToggled && (
        <button
          aria-label="Close sidebar"
          onClick={() => setNavToggled(false)}
          className="md:hidden fixed inset-0 z-40 bg-black/50"
        />
      )}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* hidden with CSS, not removed, so the desktop sync status inside it keeps running */}
        <div className={topHidden ? "hidden" : "contents"}>
          <Topbar
            employeeName={employeeName}
            employeeId={employeeId}
            role={role}
            subStatus={subStatus}
            extra={headerExtra}
            onToggleSidebar={toggleSidebar}
          />
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto">
          <ShellControlsContext.Provider value={{ topHidden, toggleTop, toggleSidebar }}>{children}</ShellControlsContext.Provider>
        </div>
      </div>
    </div>
  );
}
