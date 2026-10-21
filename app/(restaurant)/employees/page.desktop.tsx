'use client';
import { EmployeesTabs } from "./employees-tabs";
import { DesktopGuard } from "@/components/desktop-guard";

export default function EmployeesPage() {
  return (
    <DesktopGuard module="employees">{(c) => (
      <EmployeesTabs canManage={c.isAdminOrManager} />
    )}</DesktopGuard>
  );
}
