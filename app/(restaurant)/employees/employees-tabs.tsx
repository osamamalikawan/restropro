"use client";
import { TabBar, TabBody, useTabParam } from "@/components/ui/tabs";
import { EmployeesClient } from "./employees-client";
import { EmployeeLedgerClient } from "../employee-ledger/employee-ledger-client";
import { AttendanceClient } from "../attendance/attendance-client";

/** Employees, their Payments (the old Employee Ledger) and Attendance in one page. Payments is for Admin / Manager. */
export function EmployeesTabs({ canManage }: { canManage: boolean }) {
  const [tab, setTab] = useTabParam(["employees", "payments", "attendance"] as const, "employees");
  const current = tab === "payments" && !canManage ? "employees" : tab;
  return (
    <div className="min-h-screen bg-canvas text-ink-strong">
      <TabBar
        tabs={[
          { id: "employees", label: "Employees" },
          ...(canManage ? [{ id: "payments" as const, label: "Payments" }] : []),
          { id: "attendance", label: "Attendance" },
        ]}
        value={current ?? "employees"}
        onChange={setTab}
      />
      <TabBody>
        {current === "employees" && <EmployeesClient canManage={canManage} />}
        {current === "payments" && <EmployeeLedgerClient />}
        {current === "attendance" && <AttendanceClient canMark={canManage} />}
      </TabBody>
    </div>
  );
}
