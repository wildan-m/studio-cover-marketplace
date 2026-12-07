import type Stripe from "stripe";
import {
  handleDispute,
  recordPayment,
  recordRefundFromWebhook,
  recordReversalFromWebhook,
  recordTransferFromWebhook,
  releasePayoutIn,
  PAYOUT_SETUP_HOLD,
} from "@/lib/bookings/service";
import { asService, type Db } from "@/lib/db/session";
import { dispatchOutbox, queueEmail } from "@/lib/email/outbox";
import { errorMessage, logWebhook, type WebhookResult } from "@/lib/webhooks/log";
import { getPayments } from "./index";
import { verifyStripeEvent } from "./stripe-provider";

const idOf = (value: string | { id: string } | null | undefined) => (typeof value === "string" ? value : (value?.id ?? null));

async function onAccountUpdated(db: Db, account: Stripe.Account): Promise<string> {
  const transfersActive = account.capabilities?.transfers === "active";
  const rows = await db.query<{ instructor_id: string }>(
    `update public.instructor_payout_accounts
     set details_submitted = $2, transfers_active = $3, payouts_enabled = $4, requirements_due = $5,
         disabled_reason = $6, updated_at = now()
     where stripe_account_id = $1 returning instructor_id`,
    [
      account.id,
      account.details_submitted ?? false,
      transfersActive,
      account.payouts_enabled ?? false,
      account.requirements?.currently_due ?? [],
      account.requirements?.disabled_reason ?? null,
    ],
  );
  if (rows.length === 0) return `No instructor uses account ${account.id}`;
  let released = 0;
  if (transfersActive) {
    const held = await db.query<{ id: string }>(
      `select id from public.bookings
       where instructor_id = $1 and transfer_id is null and status in ('taught', 'cancelled_late') and payout_hold_reason = $2`,
      [rows[0].instructor_id, PAYOUT_SETUP_HOLD],
    );
    for (const booking of held) {
      const result = await releasePayoutIn(db, booking.id);
      if (result.status === "paid") released += 1;
    }
  }
  return `Account ${account.id}: transfers ${transfersActive ? "active" : "not active"}, ${released} held payout(s) released`;
}

async function onPaymentFailed(db: Db, intent: Stripe.PaymentIntent): Promise<string> {
  const bookingId = intent.metadata?.booking_id;
  if (!bookingId) return "No booking reference";
  const booking = await db.maybeOne<{ studio_id: string; title: string }>(
    "select b.studio_id, c.title from public.bookings b join public.covers c on c.id = b.cover_id where b.id = $1",
    [bookingId],
  );
  if (!booking) return `No booking ${bookingId}`;
  const managers = await db.query<{ email: string }>(
    "select p.email from public.studio_members m join public.profiles p on p.id = m.user_id where m.studio_id = $1",
    [booking.studio_id],
  );
  const reason = intent.last_payment_error?.message ?? "The payment did not go through.";
  for (const manager of managers) {
    await queueEmail(db, {
      to: manager.email,
      subject: `Payment failed for ${booking.title}`,
      template: "payment_failed",
      text: `${reason} Open your studio dashboard to try again.`,
    });
  }
  return `Payment failed for booking ${bookingId}`;
}

/** Applies one verified event. Returns null for event types the platform does not act on. */
export async function applyStripeEvent(db: Db, event: Stripe.Event): Promise<string | null> {
  switch (event.type) {
    case "account.updated":
      return onAccountUpdated(db, event.data.object);
    case "checkout.session.completed": {
      const session = event.data.object;
      const bookingId = session.metadata?.booking_id;
      if (!bookingId) return "No booking reference";
      await db.query(
        `update public.bookings set checkout_session_id = coalesce(checkout_session_id, $2),
                payment_intent_id = coalesce(payment_intent_id, $3) where id = $1`,
        [bookingId, session.id, idOf(session.payment_intent)],
      );
      return `Checkout ${session.id} completed for booking ${bookingId}`;
    }
    case "payment_intent.succeeded": {
      const intent = event.data.object;
      const bookingId = intent.metadata?.booking_id;
      const chargeId = idOf(intent.latest_charge);
      if (!bookingId || !chargeId) return "No booking reference";
      return recordPayment(db, { bookingId, paymentIntentId: intent.id, chargeId, amountCents: intent.amount_received });
    }
    case "payment_intent.payment_failed":
      return onPaymentFailed(db, event.data.object);
    case "transfer.created": {
      const transfer = event.data.object;
      const bookingId = transfer.metadata?.booking_id;
      if (!bookingId) return "No booking reference";
      return recordTransferFromWebhook(db, { bookingId, transferId: transfer.id, amountCents: transfer.amount });
    }
    case "transfer.reversed": {
      const transfer = event.data.object;
      const bookingId = transfer.metadata?.booking_id;
      if (!bookingId) return "No booking reference";
      const results: string[] = [];
      for (const reversal of transfer.reversals?.data ?? []) {
        results.push(await recordReversalFromWebhook(db, { bookingId, reversalId: reversal.id, amountCents: reversal.amount }));
      }
      return results.join("; ") || "No reversals listed";
    }
    case "refund.created": {
      const refund = event.data.object;
      const bookingId = refund.metadata?.booking_id;
      if (!bookingId) return "No booking reference";
      return recordRefundFromWebhook(db, { bookingId, refundId: refund.id, amountCents: refund.amount });
    }
    case "charge.dispute.created": {
      const dispute = event.data.object;
      const chargeId = idOf(dispute.charge);
      if (!chargeId) return "No charge reference";
      return handleDispute(db, chargeId, dispute.id);
    }
    default:
      return null;
  }
}

/**
 * Entry point for Stripe webhooks (and for the local simulator, which signs its
 * events the same way). The processed_events insert and the side effects share
 * one transaction: a redelivered event is skipped, and a failed one rolls back
 * completely so Stripe's retry can run it again.
 */
export async function handleStripeWebhook(rawBody: string, signature: string | null): Promise<WebhookResult> {
  let event: Stripe.Event;
  try {
    event = verifyStripeEvent(rawBody, signature, getPayments().webhookSecrets);
  } catch (error) {
    const detail = `Signature check failed: ${errorMessage(error)}`;
    await logWebhook({ provider: "stripe", outcome: "rejected", detail });
    return { status: 400, outcome: "rejected", detail };
  }
  try {
    const { outcome, detail } = await asService(async (db) => {
      const fresh = await db.query(
        "insert into public.processed_events (provider, event_id, event_type) values ('stripe', $1, $2) on conflict do nothing returning event_id",
        [event.id, event.type],
      );
      if (fresh.length === 0) return { outcome: "duplicate" as const, detail: "Already processed; skipped" };
      const applied = await applyStripeEvent(db, event);
      return applied === null
        ? { outcome: "ignored" as const, detail: "Event type not used by the platform" }
        : { outcome: "processed" as const, detail: applied };
    });
    await logWebhook({ provider: "stripe", eventId: event.id, eventType: event.type, outcome, detail, payload: event });
    await dispatchOutbox();
    return { status: 200, outcome, detail, eventId: event.id };
  } catch (error) {
    const detail = errorMessage(error);
    await logWebhook({ provider: "stripe", eventId: event.id, eventType: event.type, outcome: "failed", detail, payload: event });
    return { status: 500, outcome: "failed", detail, eventId: event.id };
  }
}
