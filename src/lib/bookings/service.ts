import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Viewer } from "@/lib/auth/types";
import { asService, asUser, type Db } from "@/lib/db/session";
import { dispatchOutbox, queueEmail } from "@/lib/email/outbox";
import { appUrl } from "@/lib/env";
import { money, when, zonedLocalToDate } from "@/lib/format";
import { getPayments } from "@/lib/payments";
import { cancellationQuote, platformFee, type CancellationQuote } from "@/lib/pricing";
import { platformFeeRef, recordLedger } from "./ledger";

export class BookingError extends Error {}

export const PAYOUT_SETUP_HOLD = "Waiting on instructor payout setup";
export const DISPUTE_HOLD = "Studio payment disputed";

export const DISCIPLINES = ["Reformer Pilates", "Mat Pilates", "Barre", "Vinyasa Yoga", "Yin Yoga", "Hot Yoga", "Indoor Cycling", "HIIT"] as const;

export interface BookingRecord {
  id: string;
  cover_id: string;
  studio_id: string;
  instructor_id: string;
  status: string;
  fee_cents: number;
  platform_fee_cents: number;
  currency: string;
  transfer_group: string;
  checkout_session_id: string | null;
  payment_intent_id: string | null;
  charge_id: string | null;
  transfer_id: string | null;
  payout_hold_reason: string | null;
  refunded_cents: number;
  instructor_paid_cents: number;
  reversed_cents: number;
  title: string;
  starts_at: Date;
  studio_name: string;
  timezone: string;
  instructor_name: string;
  instructor_email: string;
}

const BOOKING_SELECT = `
  select b.*, c.title, c.starts_at, s.name as studio_name, s.timezone,
         i.display_name as instructor_name, p.email as instructor_email
  from public.bookings b
  join public.covers c on c.id = b.cover_id
  join public.studios s on s.id = b.studio_id
  join public.instructors i on i.id = b.instructor_id
  join public.profiles p on p.id = i.user_id`;

async function lockBooking(db: Db, bookingId: string): Promise<BookingRecord> {
  const booking = await db.maybeOne<BookingRecord>(`${BOOKING_SELECT} where b.id = $1 for update of b`, [bookingId]);
  if (!booking) throw new BookingError("Booking not found");
  return booking;
}

async function emailStudio(db: Db, studioId: string, subject: string, template: string, text: string) {
  const managers = await db.query<{ email: string }>(
    "select p.email from public.studio_members m join public.profiles p on p.id = m.user_id where m.studio_id = $1",
    [studioId],
  );
  for (const manager of managers) await queueEmail(db, { to: manager.email, subject, template, text });
}

/** Confirms through RLS that the signed-in user can see the booking at all. */
async function visibleBooking(viewer: Viewer, bookingId: string) {
  const row = await asUser(viewer.claims, (db) =>
    db.maybeOne<{ id: string; studio_id: string; status: string }>(
      "select id, studio_id, status from public.bookings where id = $1",
      [bookingId],
    ),
  );
  if (!row) throw new BookingError("Booking not found");
  return row;
}

function assertStudioManager(viewer: Viewer, studioId: string) {
  if (viewer.accountType === "admin") return;
  if (!viewer.studioIds.includes(studioId)) throw new BookingError("Only the studio's managers can do that");
}

function translatePgError(error: unknown): never {
  const code = (error as { code?: string }).code;
  if (code === "23505") throw new BookingError("That has already been done");
  if (code === "42501") throw new BookingError("You do not have access to do that");
  throw error;
}

export const coverInput = z.object({
  studioId: z.uuid(),
  title: z.string().trim().min(3).max(120),
  discipline: z.enum(DISCIPLINES),
  startsAtLocal: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Pick a date and time"),
  durationMinutes: z.coerce.number().int().min(15).max(240),
  feeDollars: z.coerce.number().min(10).max(1000),
  notes: z.string().trim().max(1000).default(""),
});

export async function postCover(viewer: Viewer, input: z.input<typeof coverInput>): Promise<string> {
  const data = coverInput.parse(input);
  assertStudioManager(viewer, data.studioId);
  const studio = await asUser(viewer.claims, (db) =>
    db.one<{ timezone: string }>("select timezone from public.studios where id = $1", [data.studioId]),
  );
  const startsAt = zonedLocalToDate(data.startsAtLocal, studio.timezone);
  if (startsAt.getTime() <= Date.now()) throw new BookingError("Pick a start time in the future");
  return asUser(viewer.claims, async (db) => {
    const row = await db.one<{ id: string }>(
      `insert into public.covers (studio_id, title, discipline, starts_at, duration_minutes, fee_cents, notes, created_by)
       values ($1, $2, $3, $4, $5, $6, $7, auth.uid()) returning id`,
      [data.studioId, data.title, data.discipline, startsAt, data.durationMinutes, Math.round(data.feeDollars * 100), data.notes],
    );
    return row.id;
  }).catch(translatePgError);
}

export async function applyToCover(viewer: Viewer, coverId: string, message: string): Promise<void> {
  if (!viewer.instructorId) throw new BookingError("Only approved instructors can apply for covers");
  await asUser(viewer.claims, (db) =>
    db.query("insert into public.cover_applications (cover_id, instructor_id, message) values ($1, $2, $3)", [
      coverId,
      viewer.instructorId,
      message.trim().slice(0, 500),
    ]),
  ).catch((error) => {
    if ((error as { code?: string }).code === "23505") throw new BookingError("You already applied for this cover");
    if ((error as { code?: string }).code === "42501") throw new BookingError("This cover is no longer open");
    throw error;
  });
  await asService(async (db) => {
    const cover = await db.one<{ studio_id: string; title: string; starts_at: Date; timezone: string }>(
      "select c.studio_id, c.title, c.starts_at, s.timezone from public.covers c join public.studios s on s.id = c.studio_id where c.id = $1",
      [coverId],
    );
    await emailStudio(
      db,
      cover.studio_id,
      `New applicant for ${cover.title}`,
      "cover_application_received",
      `${viewer.displayName} applied to cover ${cover.title} on ${when(cover.starts_at, cover.timezone)}. Review applicants in your studio dashboard.`,
    );
  });
  await dispatchOutbox();
}

export async function withdrawApplication(viewer: Viewer, applicationId: string): Promise<void> {
  const rows = await asUser(viewer.claims, (db) =>
    db.query("update public.cover_applications set status = 'withdrawn' where id = $1 and status = 'pending' returning id", [applicationId]),
  ).catch(translatePgError);
  if (rows.length === 0) throw new BookingError("Only pending applications can be withdrawn");
}

async function createBooking(db: Db, input: { coverId: string; instructorId: string; matchedBy: "studio" | "admin" }): Promise<string> {
  const cover = await db.maybeOne<{ id: string; studio_id: string; title: string; starts_at: Date; fee_cents: number; currency: string }>(
    `update public.covers set status = 'matched'
     where id = $1 and status = 'open' and starts_at > now()
     returning id, studio_id, title, starts_at, fee_cents, currency`,
    [input.coverId],
  );
  if (!cover) throw new BookingError("This cover is no longer open");
  const instructor = await db.maybeOne<{ display_name: string; email: string }>(
    "select i.display_name, p.email from public.instructors i join public.profiles p on p.id = i.user_id where i.id = $1 and i.status = 'approved'",
    [input.instructorId],
  );
  if (!instructor) throw new BookingError("Instructor is not approved");
  const id = randomUUID();
  await db.query(
    `insert into public.bookings (id, cover_id, studio_id, instructor_id, fee_cents, platform_fee_cents, currency, transfer_group, matched_by)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [id, cover.id, cover.studio_id, input.instructorId, cover.fee_cents, platformFee(cover.fee_cents), cover.currency, `booking_${id}`, input.matchedBy],
  );
  await db.query(
    `update public.cover_applications
     set status = case when instructor_id = $2 then 'accepted'::public.cover_application_status
                       else 'declined'::public.cover_application_status end
     where cover_id = $1 and status = 'pending'`,
    [cover.id, input.instructorId],
  );
  await queueEmail(db, {
    to: instructor.email,
    subject: `You're confirmed for ${cover.title}`,
    template: "booking_confirmed_instructor",
    text: `You are confirmed to teach ${cover.title} on ${when(cover.starts_at)}. The studio pays through Class Cover Exchange and you are paid out after the class.`,
  });
  await emailStudio(
    db,
    cover.studio_id,
    `Payment needed for ${cover.title}`,
    "booking_payment_due",
    `${instructor.display_name} is confirmed for ${cover.title}. Pay ${money(cover.fee_cents)} to lock the booking. Funds are held until the class is taught.`,
  );
  return id;
}

export async function confirmApplicant(viewer: Viewer, coverApplicationId: string) {
  const application = await asUser(viewer.claims, (db) =>
    db.maybeOne<{ cover_id: string; instructor_id: string; status: string; studio_id: string }>(
      `select a.cover_id, a.instructor_id, a.status, c.studio_id
       from public.cover_applications a join public.covers c on c.id = a.cover_id where a.id = $1`,
      [coverApplicationId],
    ),
  );
  if (!application) throw new BookingError("Application not found");
  assertStudioManager(viewer, application.studio_id);
  if (application.status !== "pending") throw new BookingError("This applicant is no longer available");
  const bookingId = await asService((db) =>
    createBooking(db, { coverId: application.cover_id, instructorId: application.instructor_id, matchedBy: "studio" }),
  );
  await dispatchOutbox();
  const checkout = await startCheckout(viewer, bookingId);
  return { bookingId, checkoutUrl: checkout.url };
}

export async function startCheckout(viewer: Viewer, bookingId: string) {
  const visible = await visibleBooking(viewer, bookingId);
  assertStudioManager(viewer, visible.studio_id);
  const booking = await asService((db) => db.one<BookingRecord>(`${BOOKING_SELECT} where b.id = $1`, [bookingId]));
  if (booking.status !== "awaiting_payment") throw new BookingError("This booking is already paid or closed");
  const billing = await asService((db) =>
    db.maybeOne<{ billing_email: string }>("select billing_email from public.studio_billing where studio_id = $1", [booking.studio_id]),
  );
  const checkout = await getPayments().createCheckout({
    bookingId,
    amountCents: booking.fee_cents,
    currency: booking.currency,
    description: `Cover class: ${booking.title} at ${booking.studio_name}`,
    transferGroup: booking.transfer_group,
    customerEmail: billing?.billing_email ?? viewer.email,
    successUrl: `${appUrl()}/studio?notice=${encodeURIComponent("Payment received. Funds are held until the class is taught.")}`,
    cancelUrl: `${appUrl()}/studio?notice=${encodeURIComponent("Checkout closed before payment.")}`,
  });
  await asService((db) =>
    db.query("update public.bookings set checkout_session_id = $2 where id = $1", [bookingId, checkout.sessionId]),
  );
  return checkout;
}

/** Applies a successful payment reported by Stripe. Runs inside the webhook transaction. */
export async function recordPayment(db: Db, input: { bookingId: string; paymentIntentId: string; chargeId: string; amountCents: number }) {
  const booking = await lockBooking(db, input.bookingId);
  if (booking.status !== "awaiting_payment") return `Booking already ${booking.status}`;
  await db.query(
    "update public.bookings set status = 'funds_held', payment_intent_id = $2, charge_id = $3, paid_at = now() where id = $1",
    [booking.id, input.paymentIntentId, input.chargeId],
  );
  await recordLedger(db, {
    bookingId: booking.id,
    studioId: booking.studio_id,
    instructorId: booking.instructor_id,
    kind: "charge",
    amountCents: input.amountCents,
    externalRef: input.chargeId,
    memo: `Studio payment for ${booking.title}`,
  });
  await emailStudio(db, booking.studio_id, `Payment received for ${booking.title}`, "payment_received",
    `We received ${money(input.amountCents)} for ${booking.title}. The funds are held until the class is marked as taught.`);
  await queueEmail(db, {
    to: booking.instructor_email,
    subject: `Payment secured for ${booking.title}`,
    template: "payment_secured_instructor",
    text: `${booking.studio_name} has paid for ${booking.title} on ${when(booking.starts_at, booking.timezone)}. You will be paid out after the class.`,
  });
  return `Booking ${booking.id} paid, funds held`;
}

async function recordTransfer(db: Db, booking: BookingRecord, transferId: string, amountCents: number) {
  await recordLedger(db, {
    bookingId: booking.id,
    studioId: booking.studio_id,
    instructorId: booking.instructor_id,
    kind: "transfer",
    amountCents,
    externalRef: transferId,
    memo: booking.status === "cancelled_late" ? `Late cancellation fee for ${booking.title}` : `Payout for ${booking.title}`,
  });
  await recordLedger(db, {
    bookingId: booking.id,
    studioId: booking.studio_id,
    instructorId: booking.instructor_id,
    kind: "platform_fee",
    amountCents: booking.platform_fee_cents,
    externalRef: platformFeeRef(transferId),
    memo: `Platform fee on ${booking.title}`,
  });
}

export type PayoutResult = { status: "paid"; transferId: string } | { status: "held"; reason: string };

/**
 * Sends the instructor's share once a booking is payable. Holds the payout,
 * rather than failing, when the connected account cannot receive transfers yet;
 * account.updated releases it.
 */
export async function releasePayoutIn(db: Db, bookingId: string): Promise<PayoutResult> {
  const booking = await lockBooking(db, bookingId);
  if (booking.transfer_id) return { status: "paid", transferId: booking.transfer_id };
  if (booking.status !== "taught" && booking.status !== "cancelled_late") {
    throw new BookingError(`Booking is ${booking.status}; there is nothing to pay out`);
  }
  if (booking.payout_hold_reason === DISPUTE_HOLD) return { status: "held", reason: DISPUTE_HOLD };
  const account = await db.maybeOne<{ stripe_account_id: string; transfers_active: boolean }>(
    "select stripe_account_id, transfers_active from public.instructor_payout_accounts where instructor_id = $1",
    [booking.instructor_id],
  );
  const amountCents = booking.fee_cents - booking.refunded_cents - booking.platform_fee_cents;
  if (!account?.transfers_active) {
    if (booking.payout_hold_reason !== PAYOUT_SETUP_HOLD) {
      await db.query("update public.bookings set payout_hold_reason = $2 where id = $1", [booking.id, PAYOUT_SETUP_HOLD]);
      await queueEmail(db, {
        to: booking.instructor_email,
        subject: "Finish payout setup to get paid",
        template: "payout_setup_needed",
        text: `${money(amountCents)} for ${booking.title} is ready for you. Finish payout setup in your dashboard and it will be sent automatically.`,
      });
    }
    return { status: "held", reason: PAYOUT_SETUP_HOLD };
  }
  if (!booking.charge_id) throw new BookingError("Booking has no recorded charge");
  const transfer = await getPayments().createTransfer({
    bookingId: booking.id,
    amountCents,
    currency: booking.currency,
    destinationAccountId: account.stripe_account_id,
    transferGroup: booking.transfer_group,
    sourceChargeId: booking.charge_id,
    description: `${booking.title} at ${booking.studio_name}`,
  });
  await db.query(
    `update public.bookings
     set transfer_id = $2, instructor_paid_cents = $3, payout_hold_reason = null, paid_out_at = now(),
         status = case when status = 'taught' then 'paid_out'::public.booking_status else status end
     where id = $1`,
    [booking.id, transfer.transferId, transfer.amountCents],
  );
  await recordTransfer(db, booking, transfer.transferId, transfer.amountCents);
  await queueEmail(db, {
    to: booking.instructor_email,
    subject: `Payout sent: ${money(transfer.amountCents)}`,
    template: "payout_sent",
    text: `${money(transfer.amountCents)} for ${booking.title} at ${booking.studio_name} is on its way to your bank account.`,
  });
  return { status: "paid", transferId: transfer.transferId };
}

export async function releasePayout(bookingId: string): Promise<PayoutResult> {
  const result = await asService((db) => releasePayoutIn(db, bookingId));
  await dispatchOutbox();
  return result;
}

export async function markTaught(viewer: Viewer, bookingId: string): Promise<PayoutResult> {
  const visible = await visibleBooking(viewer, bookingId);
  assertStudioManager(viewer, visible.studio_id);
  const result = await asService(async (db) => {
    const booking = await lockBooking(db, bookingId);
    if (booking.status !== "funds_held") throw new BookingError("Only paid bookings can be marked as taught");
    if (new Date(booking.starts_at).getTime() > Date.now()) throw new BookingError("The class has not started yet");
    await db.query("update public.bookings set status = 'taught', taught_at = now() where id = $1", [bookingId]);
    await db.query("update public.covers set status = 'closed' where id = $1", [booking.cover_id]);
    return releasePayoutIn(db, bookingId);
  });
  await dispatchOutbox();
  return result;
}

export interface CancellationResult {
  kind: "unpaid" | CancellationQuote["kind"];
  refundCents: number;
  payout?: PayoutResult;
}

export async function cancelBooking(viewer: Viewer, bookingId: string, now: Date = new Date()): Promise<CancellationResult> {
  const visible = await visibleBooking(viewer, bookingId);
  assertStudioManager(viewer, visible.studio_id);
  const result = await asService(async (db): Promise<CancellationResult> => {
    const booking = await lockBooking(db, bookingId);
    if (booking.status === "awaiting_payment") {
      await db.query("update public.bookings set status = 'cancelled', cancelled_at = $2 where id = $1", [bookingId, now]);
      await db.query("update public.covers set status = 'cancelled' where id = $1", [booking.cover_id]);
      await queueEmail(db, {
        to: booking.instructor_email,
        subject: `${booking.title} was cancelled`,
        template: "booking_cancelled_unpaid",
        text: `${booking.studio_name} cancelled ${booking.title} before paying. No action is needed.`,
      });
      return { kind: "unpaid", refundCents: 0 };
    }
    if (booking.status !== "funds_held") throw new BookingError("This booking can no longer be cancelled");
    if (new Date(booking.starts_at).getTime() <= now.getTime()) throw new BookingError("The class has already started; mark it taught or contact support");
    if (!booking.payment_intent_id) throw new BookingError("Booking has no recorded payment");
    const quote = cancellationQuote(booking.fee_cents, new Date(booking.starts_at), now);
    const refund = await getPayments().createRefund({
      bookingId,
      paymentIntentId: booking.payment_intent_id,
      amountCents: quote.refundCents,
      reason: quote.kind === "full_refund" ? "cancelled_in_time" : "cancelled_late",
    });
    await db.query(
      "update public.bookings set status = $2, refunded_cents = $3, platform_fee_cents = $4, cancelled_at = $5 where id = $1",
      [bookingId, quote.kind === "full_refund" ? "cancelled_refunded" : "cancelled_late", refund.amountCents, quote.platformFeeCents, now],
    );
    await db.query("update public.covers set status = 'cancelled' where id = $1", [booking.cover_id]);
    await recordLedger(db, {
      bookingId,
      studioId: booking.studio_id,
      instructorId: booking.instructor_id,
      kind: "refund",
      amountCents: refund.amountCents,
      externalRef: refund.refundId,
      memo: quote.kind === "full_refund" ? `Full refund, ${booking.title} cancelled in time` : `Partial refund, ${booking.title} cancelled late`,
    });
    await emailStudio(db, booking.studio_id, `${booking.title} cancelled`, "booking_cancelled_studio",
      quote.kind === "full_refund"
        ? `${booking.title} is cancelled and ${money(refund.amountCents)} is refunded in full.`
        : `${booking.title} was cancelled less than 24 hours before the class. ${money(refund.amountCents)} is refunded; ${money(quote.lateFeeCents)} is kept as the late cancellation fee.`);
    await queueEmail(db, {
      to: booking.instructor_email,
      subject: `${booking.title} was cancelled`,
      template: "booking_cancelled_instructor",
      text:
        quote.kind === "full_refund"
          ? `${booking.studio_name} cancelled ${booking.title} more than 24 hours ahead.`
          : `${booking.studio_name} cancelled ${booking.title} inside 24 hours. You receive a late cancellation fee of ${money(quote.instructorCents)}.`,
    });
    if (quote.kind === "late") {
      const payout = await releasePayoutIn(db, bookingId);
      return { kind: quote.kind, refundCents: refund.amountCents, payout };
    }
    return { kind: quote.kind, refundCents: refund.amountCents };
  });
  await dispatchOutbox();
  return result;
}

/** A disputed charge: claw back the instructor's transfer if it went out, otherwise hold it. */
export async function handleDispute(db: Db, chargeId: string, disputeId: string): Promise<string> {
  const row = await db.maybeOne<{ id: string }>("select id from public.bookings where charge_id = $1", [chargeId]);
  if (!row) return `No booking for charge ${chargeId}`;
  const booking = await lockBooking(db, row.id);
  if (booking.transfer_id && (booking.status === "paid_out" || booking.status === "cancelled_late")) {
    const reversal = await getPayments().reverseTransfer({
      bookingId: booking.id,
      transferId: booking.transfer_id,
      amountCents: booking.instructor_paid_cents,
      reason: `dispute ${disputeId}`,
    });
    await db.query(
      "update public.bookings set status = 'reversed', reversed_cents = $2, payout_hold_reason = $3 where id = $1",
      [booking.id, reversal.amountCents, DISPUTE_HOLD],
    );
    await recordLedger(db, {
      bookingId: booking.id,
      studioId: booking.studio_id,
      instructorId: booking.instructor_id,
      kind: "transfer_reversal",
      amountCents: reversal.amountCents,
      externalRef: reversal.reversalId,
      memo: `Payout reversed after a disputed payment for ${booking.title}`,
    });
    await queueEmail(db, {
      to: booking.instructor_email,
      subject: `Payout reversed for ${booking.title}`,
      template: "transfer_reversed",
      text: `The studio's payment for ${booking.title} was disputed, so ${money(reversal.amountCents)} was taken back from your payout account. Our team will contact you.`,
    });
    return `Dispute ${disputeId}: reversed ${booking.transfer_id}`;
  }
  if (booking.status === "funds_held" || booking.status === "taught") {
    await db.query("update public.bookings set payout_hold_reason = $2 where id = $1", [booking.id, DISPUTE_HOLD]);
    return `Dispute ${disputeId}: payout held`;
  }
  return `Dispute ${disputeId}: booking is ${booking.status}, nothing to reverse`;
}

/** Adopts a transfer that Stripe reports but the API response never recorded. */
export async function recordTransferFromWebhook(db: Db, input: { bookingId: string; transferId: string; amountCents: number }) {
  const booking = await lockBooking(db, input.bookingId);
  if (!booking.transfer_id) {
    await db.query(
      `update public.bookings
       set transfer_id = $2, instructor_paid_cents = $3, payout_hold_reason = null, paid_out_at = now(),
           status = case when status = 'taught' then 'paid_out'::public.booking_status else status end
       where id = $1`,
      [booking.id, input.transferId, input.amountCents],
    );
  }
  await recordTransfer(db, booking, input.transferId, input.amountCents);
  return `Transfer ${input.transferId} recorded`;
}

export async function recordRefundFromWebhook(db: Db, input: { bookingId: string; refundId: string; amountCents: number }) {
  const booking = await db.maybeOne<{ studio_id: string; instructor_id: string; title: string }>(
    "select b.studio_id, b.instructor_id, c.title from public.bookings b join public.covers c on c.id = b.cover_id where b.id = $1",
    [input.bookingId],
  );
  if (!booking) return `No booking ${input.bookingId}`;
  await recordLedger(db, {
    bookingId: input.bookingId,
    studioId: booking.studio_id,
    instructorId: booking.instructor_id,
    kind: "refund",
    amountCents: input.amountCents,
    externalRef: input.refundId,
    memo: `Refund for ${booking.title}`,
  });
  return `Refund ${input.refundId} recorded`;
}

export async function recordReversalFromWebhook(db: Db, input: { bookingId: string; reversalId: string; amountCents: number }) {
  const booking = await lockBooking(db, input.bookingId);
  await recordLedger(db, {
    bookingId: booking.id,
    studioId: booking.studio_id,
    instructorId: booking.instructor_id,
    kind: "transfer_reversal",
    amountCents: input.amountCents,
    externalRef: input.reversalId,
    memo: `Payout reversed for ${booking.title}`,
  });
  if (booking.status === "paid_out" || booking.status === "cancelled_late") {
    await db.query("update public.bookings set status = 'reversed', reversed_cents = reversed_cents + $2 where id = $1", [booking.id, input.amountCents]);
  }
  return `Reversal ${input.reversalId} recorded`;
}

/** Admin: match an open cover to any approved instructor, or swap the instructor before payout. */
export async function adminAssign(viewer: Viewer, coverId: string, instructorId: string) {
  if (viewer.accountType !== "admin") throw new BookingError("Only admins can assign instructors");
  const result = await asService(async (db) => {
    const cover = await db.maybeOne<{ status: string }>("select status from public.covers where id = $1", [coverId]);
    if (!cover) throw new BookingError("Cover not found");
    if (cover.status === "open") {
      const bookingId = await createBooking(db, { coverId, instructorId, matchedBy: "admin" });
      return { action: "matched" as const, bookingId };
    }
    const booking = await db.maybeOne<{ id: string }>("select id from public.bookings where cover_id = $1", [coverId]);
    if (!booking) throw new BookingError("This cover has no booking to change");
    const locked = await lockBooking(db, booking.id);
    if (locked.status !== "awaiting_payment" && locked.status !== "funds_held") {
      throw new BookingError("The instructor can only be changed before the payout");
    }
    if (locked.instructor_id === instructorId) throw new BookingError("That instructor is already booked");
    const next = await db.maybeOne<{ display_name: string; email: string }>(
      "select i.display_name, p.email from public.instructors i join public.profiles p on p.id = i.user_id where i.id = $1 and i.status = 'approved'",
      [instructorId],
    );
    if (!next) throw new BookingError("Instructor is not approved");
    await db.query("update public.bookings set instructor_id = $2, matched_by = 'admin' where id = $1", [locked.id, instructorId]);
    await queueEmail(db, {
      to: next.email,
      subject: `You're confirmed for ${locked.title}`,
      template: "booking_reassigned_new",
      text: `Our team booked you for ${locked.title} at ${locked.studio_name} on ${when(locked.starts_at, locked.timezone)}.`,
    });
    await queueEmail(db, {
      to: locked.instructor_email,
      subject: `Change to ${locked.title}`,
      template: "booking_reassigned_previous",
      text: `${locked.title} at ${locked.studio_name} has been reassigned. You are no longer booked for it.`,
    });
    return { action: "reassigned" as const, bookingId: locked.id };
  });
  await dispatchOutbox();
  return result;
}

export async function startPayoutOnboarding(viewer: Viewer): Promise<string> {
  const instructorId = viewer.instructorId;
  if (!instructorId) throw new BookingError("Only approved instructors can set up payouts");
  let account = await asService((db) =>
    db.maybeOne<{ stripe_account_id: string }>("select stripe_account_id from public.instructor_payout_accounts where instructor_id = $1", [instructorId]),
  );
  if (!account) {
    const created = await getPayments().createConnectedAccount({ instructorId, email: viewer.email });
    await asService((db) =>
      db.query(
        "insert into public.instructor_payout_accounts (instructor_id, stripe_account_id) values ($1, $2) on conflict (instructor_id) do nothing",
        [instructorId, created.accountId],
      ),
    );
    account = { stripe_account_id: created.accountId };
  }
  const link = await getPayments().createOnboardingLink({
    accountId: account.stripe_account_id,
    refreshUrl: `${appUrl()}/instructor/payouts/refresh`,
    returnUrl: `${appUrl()}/instructor?notice=${encodeURIComponent("Payout setup updated.")}`,
    requestId: randomUUID(),
  });
  return link.url;
}
