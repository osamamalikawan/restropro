import { redirect } from "next/navigation";

/** Moved: this is now a tab of another page. Old links and bookmarks land there. */
export default function UnpaidOrdersPage() {
  redirect("/sales?tab=unpaid");
}
