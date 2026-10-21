"use client";
import { TabBar, TabBody, useTabParam } from "@/components/ui/tabs";
import { SettingsClient } from "./settings-client";
import { PrinterSettings } from "../printer-settings/printer-settings-client";

/** Settings and Printer settings in one page. Printers needs the Settings permission. */
export function SettingsTabs({ canSettings, canTables, canManageTables }: { canSettings: boolean; canTables: boolean; canManageTables: boolean }) {
  const [tab, setTab] = useTabParam(["settings", "printers"] as const, "settings");
  const current = tab === "printers" && !canSettings ? "settings" : tab;
  return (
    <div className="min-h-screen bg-canvas text-ink-strong">
      <TabBar
        tabs={[{ id: "settings", label: "Settings" }, ...(canSettings ? [{ id: "printers" as const, label: "Printers" }] : [])]}
        value={current ?? "settings"}
        onChange={setTab}
      />
      <TabBody>
        {current === "settings" && <SettingsClient canSettings={canSettings} canTables={canTables} canManageTables={canManageTables} />}
        {current === "printers" && (
          <main className="p-6 md:p-8">
            <h1 className="font-display text-2xl font-bold mb-1">Printer settings</h1>
            <p className="text-sm text-ink-mid mb-6">Saved per computer, since a USB or network printer only makes sense on the PC that reaches it.</p>
            <PrinterSettings />
          </main>
        )}
      </TabBody>
    </div>
  );
}
