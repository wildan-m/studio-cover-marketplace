"use server";

import { approveApplication, rejectApplication, sendAgreement } from "@/lib/applications/service";
import { requireViewer } from "@/lib/auth/session";
import { adminAssign, releasePayout } from "@/lib/bookings/service";
import { asService } from "@/lib/db/session";
import { localSimulator } from "@/lib/payments";
import { signStripePayload } from "@/lib/payments/stripe-provider";
import { handleStripeWebhook } from "@/lib/payments/webhook";
import { attempt, field } from "./helpers";

export async function sendAgreementAction(formData: FormData) {
  const viewer = await requireViewer("admin");
  await attempt("/admin/applications", async () => {
    await sendAgreement(viewer, field(formData, "applicationId"));
    return "Contractor agreement sent for signature.";
  });
}

export async function approveAction(formData: FormData) {
  const viewer = await requireViewer("admin");
  await attempt("/admin/applications", async () => {
    const { slug } = await approveApplication(viewer, field(formData, "applicationId"));
    return `Approved. Public profile: /instructors/${slug}`;
  });
}

export async function rejectAction(formData: FormData) {
  const viewer = await requireViewer("admin");
  await attempt("/admin/applications", async () => {
    await rejectApplication(viewer, field(formData, "applicationId"), field(formData, "note"));
    return "Application rejected.";
  });
}

export async function assignAction(formData: FormData) {
  const viewer = await requireViewer("admin");
  await attempt("/admin/matches", async () => {
    const result = await adminAssign(viewer, field(formData, "coverId"), field(formData, "instructorId"));
    return result.action === "matched"
      ? "Instructor matched. The studio has been asked to pay."
      : "Instructor changed. The payout will go to the new instructor.";
  });
}

export async function retryPayoutAction(formData: FormData) {
  await requireViewer("admin");
  await attempt("/admin/ledger", async () => {
    const result = await releasePayout(field(formData, "bookingId"));
    return result.status === "paid" ? `Payout sent (${result.transferId}).` : `Still held: ${result.reason}.`;
  });
}

/** Local mode only: has the simulator report a disputed charge, as Stripe would. */
export async function simulateDisputeAction(formData: FormData) {
  await requireViewer("admin");
  await attempt("/admin/ledger", async () => {
    const booking = await asService((db) =>
      db.one<{ charge_id: string; fee_cents: number }>("select charge_id, fee_cents from public.bookings where id = $1", [field(formData, "bookingId")]),
    );
    await localSimulator().openDispute(booking.charge_id, booking.fee_cents);
    return "Dispute received from the payment simulator. See the webhook log for the outcome.";
  });
}

/** Local mode only: delivers a logged event again, signed afresh, to show duplicate handling. */
export async function replayWebhookAction(formData: FormData) {
  await requireViewer("admin");
  await attempt("/admin/webhooks", async () => {
    const simulator = localSimulator();
    const row = await asService((db) =>
      db.one<{ payload: unknown }>("select payload from public.webhook_log where id = $1 and provider = 'stripe'", [field(formData, "logId")]),
    );
    const payload = JSON.stringify(row.payload);
    const result = await handleStripeWebhook(payload, signStripePayload(payload, simulator.webhookSecret));
    return `Redelivered: ${result.outcome} (${result.detail}).`;
  });
}
