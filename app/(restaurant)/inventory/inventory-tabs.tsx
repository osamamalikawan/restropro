"use client";
import { Suspense } from "react";
import { TabBar, TabBody, useTabParam } from "@/components/ui/tabs";
import { InventoryClient } from "./inventory-client";
import { RestockClient } from "../restock/restock-client";

/** Inventory and Restock in one page (?tab=restock opens Restock; ?itemId= still pre-selects the item to restock). */
export function InventoryTabs() {
  const [tab, setTab] = useTabParam(["items", "restock"] as const, "items");
  return (
    <div className="min-h-screen bg-canvas text-ink-strong">
      <TabBar
        tabs={[
          { id: "items", label: "Inventory" },
          { id: "restock", label: "Restock" },
        ]}
        value={tab ?? "items"}
        onChange={setTab}
      />
      <TabBody>
        {tab === "items" && <InventoryClient />}
        {tab === "restock" && (
          <Suspense>
            <RestockClient />
          </Suspense>
        )}
      </TabBody>
    </div>
  );
}
