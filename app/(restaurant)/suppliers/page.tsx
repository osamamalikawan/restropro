'use client';
import { SuppliersTabs } from "./suppliers-tabs";
import { DesktopGuard } from "@/components/desktop-guard";

export default function SuppliersPage() {
  return (
    <DesktopGuard roles={["admin", "manager", "inventory"]}>{(c) => (
      <SuppliersTabs canPayments={c.isAdminOrManager} />
    )}</DesktopGuard>
  );
}
