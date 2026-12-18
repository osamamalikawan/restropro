import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { verifyStaffSessionToken, STAFF_SESSION_COOKIE } from "@/lib/auth/staff-session";
import { SuppliersTabs } from "./suppliers-tabs";

export default async function SuppliersPage() {
  const token = (await cookies()).get(STAFF_SESSION_COOKIE)?.value;
  const session = await verifyStaffSessionToken(token);
  if (!session) redirect("/login");
  if (!["admin", "manager", "inventory"].includes(session.role)) redirect("/dashboard");

  return <SuppliersTabs canPayments={session.role === "admin" || session.role === "manager"} />;
}