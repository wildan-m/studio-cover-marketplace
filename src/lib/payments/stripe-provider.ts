import Stripe from "stripe";
import { requireEnv } from "@/lib/env";
import {
  idempotencyKeys,
  type CheckoutInput,
  type PaymentsProvider,
  type RefundInput,
  type ReversalInput,
  type TransferInput,
} from "./types";

/**
 * Stripe Connect with Express accounts, using separate charges and transfers:
 * the studio is charged on the platform account, the funds stay on the platform
 * balance until the class is taught, and the instructor's share is then sent with
 * a transfer linked to the original charge (source_transaction) and grouped by
 * transfer_group. See the README for why this model fits cover bookings.
 */
export class StripeConnectProvider implements PaymentsProvider {
  readonly name = "stripe" as const;

  constructor(
    private readonly stripe: Stripe,
    readonly webhookSecrets: readonly string[],
    private readonly accountCountry = "US",
  ) {}

  static fromEnv(): StripeConnectProvider {
    const stripe = new Stripe(requireEnv("STRIPE_SECRET_KEY"), { maxNetworkRetries: 2 });
    // Stripe signs account events and connected-account events (account.updated) with separate endpoint secrets.
    const secrets = [requireEnv("STRIPE_WEBHOOK_SECRET"), process.env.STRIPE_CONNECT_WEBHOOK_SECRET].filter((s): s is string => Boolean(s));
    return new StripeConnectProvider(stripe, secrets, process.env.STRIPE_CONNECT_COUNTRY ?? "US");
  }

  async createConnectedAccount(input: { instructorId: string; email: string }) {
    const account = await this.stripe.accounts.create(
      {
        type: "express",
        country: this.accountCountry,
        email: input.email,
        business_type: "individual",
        capabilities: { transfers: { requested: true } },
        metadata: { instructor_id: input.instructorId },
      },
      { idempotencyKey: idempotencyKeys.connectAccount(input.instructorId) },
    );
    return { accountId: account.id };
  }

  async createOnboardingLink(input: { accountId: string; refreshUrl: string; returnUrl: string; requestId: string }) {
    // Account links expire within minutes, so the key is per request: it only guards network retries.
    const link = await this.stripe.accountLinks.create(
      {
        account: input.accountId,
        type: "account_onboarding",
        refresh_url: input.refreshUrl,
        return_url: input.returnUrl,
        collection_options: { fields: "eventually_due" },
      },
      { idempotencyKey: idempotencyKeys.onboardingLink(input.accountId, input.requestId) },
    );
    return { url: link.url };
  }

  async createCheckout(input: CheckoutInput) {
    const session = await this.stripe.checkout.sessions.create(
      {
        mode: "payment",
        customer_email: input.customerEmail,
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: input.currency,
              unit_amount: input.amountCents,
              product_data: { name: input.description },
            },
          },
        ],
        payment_intent_data: {
          transfer_group: input.transferGroup,
          description: input.description,
          metadata: { booking_id: input.bookingId },
        },
        metadata: { booking_id: input.bookingId },
        success_url: input.successUrl,
        cancel_url: input.cancelUrl,
      },
      { idempotencyKey: idempotencyKeys.checkout(input.bookingId) },
    );
    if (!session.url) throw new Error("Stripe did not return a Checkout URL");
    return { sessionId: session.id, url: session.url };
  }

  async createTransfer(input: TransferInput) {
    const transfer = await this.stripe.transfers.create(
      {
        amount: input.amountCents,
        currency: input.currency,
        destination: input.destinationAccountId,
        transfer_group: input.transferGroup,
        source_transaction: input.sourceChargeId,
        description: input.description,
        metadata: { booking_id: input.bookingId },
      },
      { idempotencyKey: idempotencyKeys.transfer(input.bookingId) },
    );
    return { transferId: transfer.id, amountCents: transfer.amount };
  }

  async createRefund(input: RefundInput) {
    const refund = await this.stripe.refunds.create(
      {
        payment_intent: input.paymentIntentId,
        amount: input.amountCents,
        reason: "requested_by_customer",
        metadata: { booking_id: input.bookingId, cancellation: input.reason },
      },
      { idempotencyKey: idempotencyKeys.refund(input.bookingId) },
    );
    return { refundId: refund.id, amountCents: refund.amount };
  }

  async reverseTransfer(input: ReversalInput) {
    const reversal = await this.stripe.transfers.createReversal(
      input.transferId,
      { amount: input.amountCents, metadata: { booking_id: input.bookingId, reason: input.reason } },
      { idempotencyKey: idempotencyKeys.reversal(input.bookingId) },
    );
    return { reversalId: reversal.id, amountCents: reversal.amount };
  }
}

/** Verifies the Stripe-Signature header. Used for both Stripe and the local simulator. */
export function verifyStripeEvent(rawBody: string, signatureHeader: string | null, secrets: string | readonly string[]): Stripe.Event {
  if (!signatureHeader) throw new Error("Missing Stripe-Signature header");
  let lastError: unknown = new Error("No webhook secret configured");
  for (const secret of typeof secrets === "string" ? [secrets] : secrets) {
    try {
      return Stripe.webhooks.constructEvent(rawBody, signatureHeader, secret);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

/** Produces a valid Stripe-Signature header for a payload, as Stripe's own test helper does. */
export function signStripePayload(payload: string, secret: string, timestamp?: number): string {
  return Stripe.webhooks.generateTestHeaderString({ payload, secret, timestamp });
}
