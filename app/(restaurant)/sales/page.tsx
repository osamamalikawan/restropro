'use client';
import { SalesTabs } from "./sales-tabs";
import { DesktopGuard } from "@/components/desktop-guard";

export default function SalesPage() {
  return (
    <DesktopGuard module="sales">{(c) => (
      <SalesTabs canCancel={c.isAdminOrManager} />
    )}</DesktopGuard>
  );
}
