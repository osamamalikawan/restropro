'use client';
import { RedirectTo } from "@/components/redirect-to";

export default function UnpaidOrdersPage() {
  return <RedirectTo href="/sales?tab=unpaid" />;
}
