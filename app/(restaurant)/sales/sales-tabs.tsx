"use client";
import { TabBar, TabBody, useTabParam } from "@/components/ui/tabs";
import { SalesClient } from "./sales-client";
import { UnpaidOrdersClient } from "../unpaid-orders/unpaid-orders-client";

/** Sales and Unpaid orders in one page: two tabs (?tab=unpaid opens the second). */
export function SalesTabs({ canCancel }: { canCancel: boolean }) {
  const [tab, setTab] = useTabParam(["sales", "unpaid"] as const, "sales");
  return (
    <div className="min-h-screen bg-canvas text-ink-strong">
      <TabBar
        tabs={[
          { id: "sales", label: "Sales" },
          { id: "unpaid", label: "Unpaid orders" },
        ]}
        value={tab ?? "sales"}
        onChange={setTab}
      />
      <TabBody>
        {tab === "sales" && <SalesClient canCancel={canCancel} />}
        {tab === "unpaid" && <UnpaidOrdersClient />}
      </TabBody>
    </div>
  );
}
