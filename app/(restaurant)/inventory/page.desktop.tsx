'use client';
import { InventoryTabs } from "./inventory-tabs";
import { DesktopGuard } from "@/components/desktop-guard";

export default function InventoryPage() {
  return (
    <DesktopGuard roles={["admin", "manager", "inventory"]}>{(c) => (
      <InventoryTabs />
    )}</DesktopGuard>
  );
}
