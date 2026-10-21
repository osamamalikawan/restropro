'use client';
import { PermissionsTabs } from "./permissions-tabs";
import { DesktopGuard } from "@/components/desktop-guard";

export default function PermissionsPage() {
  return (
    <DesktopGuard module="admin">{(c) => (
      <PermissionsTabs canManageUsers={c.isAdminOrManager} />
    )}</DesktopGuard>
  );
}
