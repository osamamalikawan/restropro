'use client';
import { RedirectTo } from "@/components/redirect-to";

export default function EmployeeLedgerPage() {
  return <RedirectTo href="/employees?tab=payments" />;
}
