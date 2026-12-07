import { NextResponse } from "next/server";
import { getViewer } from "@/lib/auth/session";
import { startPayoutOnboarding } from "@/lib/bookings/service";
import { appUrl } from "@/lib/env";

/** Stripe sends instructors here when an onboarding link has expired: issue a fresh one. */
export async function GET() {
  const viewer = await getViewer();
  if (!viewer || viewer.accountType !== "instructor") return NextResponse.redirect(`${appUrl()}/sign-in`);
  const url = await startPayoutOnboarding(viewer);
  return NextResponse.redirect(url.startsWith("http") ? url : `${appUrl()}${url}`);
}
