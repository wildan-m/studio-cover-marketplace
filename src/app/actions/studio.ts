"use server";

import { requireViewer } from "@/lib/auth/session";
import { cancelBooking, confirmApplicant, markTaught, postCover, startCheckout } from "@/lib/bookings/service";
import { money } from "@/lib/format";
import { attempt, field } from "./helpers";

export async function postCoverAction(formData: FormData) {
  const viewer = await requireViewer("studio", "admin");
  await attempt("/studio", async () => {
    const id = await postCover(viewer, {
      studioId: field(formData, "studioId"),
      title: field(formData, "title"),
      discipline: field(formData, "discipline") as never,
      startsAtLocal: field(formData, "startsAt"),
      durationMinutes: field(formData, "durationMinutes"),
      feeDollars: field(formData, "feeDollars"),
      notes: field(formData, "notes"),
    });
    return { redirectTo: `/studio/covers/${id}?notice=${encodeURIComponent("Cover posted. Approved instructors can apply now.")}` };
  });
}

export async function confirmApplicantAction(formData: FormData) {
  const viewer = await requireViewer("studio", "admin");
  await attempt(`/studio/covers/${field(formData, "coverId")}`, async () => {
    const { checkoutUrl } = await confirmApplicant(viewer, field(formData, "applicationId"));
    return { redirectTo: checkoutUrl };
  });
}

export async function payNowAction(formData: FormData) {
  const viewer = await requireViewer("studio", "admin");
  await attempt("/studio", async () => ({ redirectTo: (await startCheckout(viewer, field(formData, "bookingId"))).url }));
}

export async function markTaughtAction(formData: FormData) {
  const viewer = await requireViewer("studio", "admin");
  await attempt(field(formData, "returnTo") || "/studio", async () => {
    const result = await markTaught(viewer, field(formData, "bookingId"));
    return result.status === "paid"
      ? "Marked as taught. The instructor's payout is on its way."
      : `Marked as taught. Payout held: ${result.reason}.`;
  });
}

export async function cancelBookingAction(formData: FormData) {
  const viewer = await requireViewer("studio", "admin");
  await attempt(field(formData, "returnTo") || "/studio", async () => {
    const result = await cancelBooking(viewer, field(formData, "bookingId"));
    if (result.kind === "unpaid") return "Booking cancelled. Nothing was charged.";
    if (result.kind === "full_refund") return `Booking cancelled. ${money(result.refundCents)} refunded in full.`;
    return `Late cancellation. ${money(result.refundCents)} refunded; the instructor receives the late cancellation fee.`;
  });
}
