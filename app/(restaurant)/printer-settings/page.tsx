import { redirect } from "next/navigation";

/** Moved: Printer settings is now the "Printers" tab of Settings. (The desktop app keeps this route - it works offline.) */
export default function PrinterSettingsPage() {
  redirect("/settings?tab=printers");
}
