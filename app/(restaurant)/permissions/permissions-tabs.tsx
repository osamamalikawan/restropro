"use client";
import { TabBar, TabBody, useTabParam } from "@/components/ui/tabs";
import { PermissionsClient } from "./permissions-client";
import { ShiftRecordsClient } from "../shift-records/shift-records-client";

/** Users & Permissions and Shift records (every clock-in / clock-out with what was sold) in one page. */
export function PermissionsTabs({ canManageUsers }: { canManageUsers: boolean }) {
  const [tab, setTab] = useTabParam(["permissions", "shifts"] as const, "permissions");
  return (
    <div className="min-h-screen bg-canvas text-ink-strong">
      <TabBar
        tabs={[
          { id: "permissions", label: "Users & permissions" },
          { id: "shifts", label: "Shift records" },
        ]}
        value={tab ?? "permissions"}
        onChange={setTab}
      />
      <TabBody>
        {tab === "permissions" && <PermissionsClient canManageUsers={canManageUsers} />}
        {tab === "shifts" && <ShiftRecordsClient />}
      </TabBody>
    </div>
  );
}
