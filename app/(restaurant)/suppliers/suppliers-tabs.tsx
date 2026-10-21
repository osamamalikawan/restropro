"use client";
import { TabBar, TabBody, useTabParam } from "@/components/ui/tabs";
import { SuppliersClient } from "./suppliers-client";
import { SupplierLedgerClient } from "../supplier-ledger/supplier-ledger-client";

/** Suppliers and their Payments (the old Supplier Ledger) in one page. Payments is for Admin / Manager. */
export function SuppliersTabs({ canPayments }: { canPayments: boolean }) {
  const [tab, setTab] = useTabParam(["suppliers", "payments"] as const, "suppliers");
  const current = tab === "payments" && !canPayments ? "suppliers" : tab;
  return (
    <div className="min-h-screen bg-canvas text-ink-strong">
      <TabBar
        tabs={[{ id: "suppliers", label: "Suppliers" }, ...(canPayments ? [{ id: "payments" as const, label: "Payments" }] : [])]}
        value={current ?? "suppliers"}
        onChange={setTab}
      />
      <TabBody>
        {current === "suppliers" && <SuppliersClient />}
        {current === "payments" && <SupplierLedgerClient />}
      </TabBody>
    </div>
  );
}
