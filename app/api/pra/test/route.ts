import { NextResponse } from "next/server";

/** PRA is only contacted by the desktop app. */
export async function POST() {
  return NextResponse.json({ error: "PRA invoices are sent from the desktop app only." }, { status: 410 });
}
