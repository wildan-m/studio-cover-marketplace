import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { BookingError, cancelBooking, confirmApplicant, markTaught, releasePayout } from "@/lib/bookings/service";
import { closePool } from "@/lib/db/pool";
import { setPayments } from "@/lib/payments";
import { LocalPaymentsSimulator } from "@/lib/payments/simulator";
import { signStripePayload } from "@/lib/payments/stripe-provider";
import { handleStripeWebhook } from "@/lib/payments/webhook";
import { bookingByTitle, ledgerFor, resetDatabase, sql, viewer } from "./helpers/db";

let simulator: LocalPaymentsSimulator;

const amounts = (rows: { kind: string; amount_cents: number }[], kind: string) => rows.filter((r) => r.kind === kind).map((r) => r.amount_cents);

describe("money flow through the payment simulator and the webhook handler", () => {
  beforeEach(async () => {
    await resetDatabase();
    // autoDeliver off: each test decides when Stripe-shaped events arrive.
    simulator = new LocalPaymentsSimulator(process.env.LOCAL_STRIPE_WEBHOOK_SECRET as string, (payload, signature) => handleStripeWebhook(payload, signature), false);
    setPayments(simulator);
  });
  afterAll(async () => {
    setPayments(undefined);
    await closePool();
  });

  it("charges the studio, holds the funds, then transfers the instructor's share once taught", async () => {
    const manager = await viewer("manager1@classcover.test");
    const [application] = await sql<{ id: string }>(
      `select a.id from public.cover_applications a join public.covers c on c.id = a.cover_id
       join public.instructors i on i.id = a.instructor_id where c.title = 'Reformer Flow, Level 2' and i.slug = 'test-instructor-1'`,
    );
    const { bookingId, checkoutUrl } = await confirmApplicant(manager, application.id);
    expect(checkoutUrl).toMatch(/^\/local-stripe\/checkout\/cs_sim_/);
    expect((await bookingByTitle("Reformer Flow, Level 2")).status).toBe("awaiting_payment");
    const declined = await sql<{ status: string }>(
      "select a.status from public.cover_applications a join public.instructors i on i.id = a.instructor_id where i.slug = 'test-instructor-5' and a.cover_id = (select cover_id from public.bookings where id = $1)",
      [bookingId],
    );
    expect(declined[0].status).toBe("declined");

    await simulator.completeCheckout(checkoutUrl.split("/").pop() as string, "succeeded");
    const paid = await bookingByTitle("Reformer Flow, Level 2");
    expect(paid.status).toBe("funds_held");
    expect(await ledgerFor(bookingId)).toEqual([{ kind: "charge", amount_cents: 8500, external_ref: paid.charge_id }]);

    await expect(markTaught(manager, bookingId)).rejects.toThrow(BookingError);
    await sql("update public.covers set starts_at = now() - interval '2 hours' where id = (select cover_id from public.bookings where id = $1)", [bookingId]);
    const payout = await markTaught(manager, bookingId);
    expect(payout.status).toBe("paid");

    const done = await bookingByTitle("Reformer Flow, Level 2");
    expect(done.status).toBe("paid_out");
    expect(done.instructor_paid_cents).toBe(7225);
    const [transfer] = await sql<{ data: { transfer_group: string; source_transaction: string; destination: string; amount: number } }>(
      "select data from payments_sim.objects where id = $1",
      [done.transfer_id],
    );
    expect(transfer.data).toMatchObject({ transfer_group: done.transfer_group, source_transaction: paid.charge_id, destination: "acct_sim_seed_i1", amount: 7225 });

    await simulator.flush(); // transfer.created arrives after the API response was recorded
    const ledger = await ledgerFor(bookingId);
    expect(amounts(ledger, "transfer")).toEqual([7225]);
    expect(amounts(ledger, "platform_fee")).toEqual([1275]);
    const [log] = await sql<{ outcome: string }>("select outcome from public.webhook_log where event_type = 'transfer.created' order by id desc limit 1");
    expect(log.outcome).toBe("processed");
  });

  it("refunds in full when the studio cancels 24 hours or more ahead", async () => {
    const manager = await viewer("manager2@classcover.test");
    const booking = await bookingByTitle("Power Vinyasa");
    const result = await cancelBooking(manager, booking.id);
    expect(result).toMatchObject({ kind: "full_refund", refundCents: 7500 });
    await simulator.flush();
    const after = await bookingByTitle("Power Vinyasa");
    expect(after.status).toBe("cancelled_refunded");
    const ledger = await ledgerFor(booking.id);
    expect(amounts(ledger, "refund")).toEqual([7500]);
    expect(amounts(ledger, "transfer")).toEqual([]);
  });

  it("splits a late cancellation: partial refund, late fee to the instructor, platform fee kept", async () => {
    const manager = await viewer("manager1@classcover.test");
    const booking = await bookingByTitle("Lunchtime Reformer");
    const result = await cancelBooking(manager, booking.id);
    expect(result).toMatchObject({ kind: "late", refundCents: 4000, payout: { status: "paid" } });
    await simulator.flush();
    const after = await bookingByTitle("Lunchtime Reformer");
    expect(after.status).toBe("cancelled_late");
    expect(after.instructor_paid_cents).toBe(3400);
    const ledger = await ledgerFor(booking.id);
    expect(amounts(ledger, "refund")).toEqual([4000]);
    expect(amounts(ledger, "transfer")).toEqual([3400]);
    expect(amounts(ledger, "platform_fee")).toEqual([600]);
  });

  it("does not cancel a class that has already started", async () => {
    const manager = await viewer("manager1@classcover.test");
    const booking = await bookingByTitle("Reformer Flow, Level 1");
    await expect(cancelBooking(manager, booking.id)).rejects.toThrow("already started");
    expect((await bookingByTitle("Reformer Flow, Level 1")).status).toBe("funds_held");
    expect(amounts(await ledgerFor(booking.id), "refund")).toEqual([]);
  });

  it("reverses the transfer when a paid-out charge is disputed", async () => {
    const booking = await bookingByTitle("Tower Class");
    await simulator.openDispute(booking.charge_id as string, 8500);
    const after = await bookingByTitle("Tower Class");
    expect(after.status).toBe("reversed");
    const ledger = await ledgerFor(booking.id);
    expect(amounts(ledger, "transfer_reversal")).toEqual([7225]);
    const outcomes = await sql<{ event_type: string; outcome: string }>(
      "select event_type, outcome from public.webhook_log where event_type in ('charge.dispute.created', 'transfer.reversed') and event_id like 'evt_sim_%' and event_id not like 'evt_sim_seed%' order by id",
    );
    expect(outcomes).toEqual([
      { event_type: "charge.dispute.created", outcome: "processed" },
      { event_type: "transfer.reversed", outcome: "processed" },
    ]);
  });

  it("ignores a redelivered webhook event", async () => {
    const manager = await viewer("manager3@classcover.test");
    const booking = await bookingByTitle("Tempo Ride");
    const { url } = await (await import("@/lib/bookings/service")).startCheckout(manager, booking.id);
    await simulator.completeCheckout(url.split("/").pop() as string, "succeeded");
    const [event] = await sql<{ payload: unknown }>(
      "select payload from public.webhook_log where event_type = 'payment_intent.succeeded' and outcome = 'processed' order by id desc limit 1",
    );
    const before = await ledgerFor(booking.id);
    const payload = JSON.stringify(event.payload);
    const result = await handleStripeWebhook(payload, signStripePayload(payload, simulator.webhookSecret));
    expect(result).toMatchObject({ status: 200, outcome: "duplicate" });
    expect(await ledgerFor(booking.id)).toEqual(before);
    expect(amounts(before, "charge")).toEqual([6500]);
  });

  it("never pays out twice when a payout is retried, even concurrently", async () => {
    const booking = await bookingByTitle("Reformer Flow, Level 1");
    await sql("update public.bookings set status = 'taught', taught_at = now() where id = $1", [booking.id]);
    const [first, second] = await Promise.all([releasePayout(booking.id), releasePayout(booking.id)]);
    const third = await releasePayout(booking.id);
    expect(first).toEqual(second);
    expect(third).toEqual(first);
    await simulator.flush();
    expect(amounts(await ledgerFor(booking.id), "transfer")).toEqual([7225]);
    const [objects] = await sql<{ n: string }>("select count(*) as n from payments_sim.objects where kind = 'transfer'");
    expect(Number(objects.n)).toBe(1);
    // The same idempotency key returns the original object from the provider as well.
    const retry = await simulator.createTransfer({
      bookingId: booking.id, amountCents: 1, currency: "usd", destinationAccountId: "acct_other", transferGroup: booking.transfer_group, sourceChargeId: "ch_other", description: "retry",
    });
    expect(retry.transferId).toBe(first.status === "paid" ? first.transferId : "");
  });

  it("holds a payout until the instructor finishes onboarding, then releases it from account.updated", async () => {
    const booking = await bookingByTitle("Hatha Basics");
    expect(booking.payout_hold_reason).toBe("Waiting on instructor payout setup");
    await simulator.completeOnboarding("acct_sim_seed_i4", "complete");
    const after = await bookingByTitle("Hatha Basics");
    expect(after.status).toBe("paid_out");
    expect(after.payout_hold_reason).toBeNull();
    expect(amounts(await ledgerFor(booking.id), "transfer")).toEqual([5950]);
    const [account] = await sql<{ transfers_active: boolean }>("select transfers_active from public.instructor_payout_accounts where stripe_account_id = 'acct_sim_seed_i4'");
    expect(account.transfers_active).toBe(true);
  });

  it("leaves the booking unpaid when the card is declined", async () => {
    const manager = await viewer("manager3@classcover.test");
    const booking = await bookingByTitle("Tempo Ride");
    const { startCheckout } = await import("@/lib/bookings/service");
    const { url } = await startCheckout(manager, booking.id);
    await simulator.completeCheckout(url.split("/").pop() as string, "failed");
    expect((await bookingByTitle("Tempo Ride")).status).toBe("awaiting_payment");
    const [email] = await sql<{ subject: string }>("select subject from public.email_outbox where template = 'payment_failed'");
    expect(email.subject).toBe("Payment failed for Tempo Ride");
  });
});
