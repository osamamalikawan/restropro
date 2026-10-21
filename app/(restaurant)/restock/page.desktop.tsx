'use client';
import { RedirectTo } from "@/components/redirect-to";

export default function RestockPage() {
  return <RedirectTo href="/inventory?tab=restock" />;
}
