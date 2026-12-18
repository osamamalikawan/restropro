'use client';
import { RedirectTo } from "@/components/redirect-to";

export default function AttendancePage() {
  return <RedirectTo href="/employees?tab=attendance" />;
}
