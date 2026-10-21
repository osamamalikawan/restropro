'use client';
import { SettingsTabs } from "./settings-tabs";
import { DesktopGuard } from "@/components/desktop-guard";

export default function SettingsPage() {
  return (
    <DesktopGuard anyModule={["settings", "tables"]}>{(c) => (
      <SettingsTabs canSettings={c.can("settings")} canTables={c.can("tables")} canManageTables={c.isAdminOrManager} />
    )}</DesktopGuard>
  );
}
