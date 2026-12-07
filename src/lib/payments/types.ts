/**
 * Everything the marketplace needs from a payments platform. StripeConnectProvider
 * talks to Stripe; LocalPaymentsSimulator stands in for it locally and emits the
 * same signed, Stripe-shaped webhook events into the same webhook handler.
 */
export interface CheckoutInput {
  bookingId: string;
  amountCents: number;
  currency: string;
  description: string;
  transferGroup: string;
  customerEmail: string;
  successUrl: string;
  cancelUrl: string;
}

export interface TransferInput {
  bookingId: string;
  amountCents: number;
  currency: string;
  destinationAccountId: string;
  transferGroup: string;
  sourceChargeId: string;
  description: string;
}

export interface RefundInput {
  bookingId: string;
  paymentIntentId: string;
  amountCents: number;
  reason: "cancelled_in_time" | "cancelled_late";
}

export interface ReversalInput {
  bookingId: string;
  transferId: string;
  amountCents: number;
  reason: string;
}

export interface PaymentsProvider {
  readonly name: "stripe" | "local";
  /** Signing secrets accepted on the webhook endpoint (platform events, and connected-account events). */
  readonly webhookSecrets: readonly string[];
  createConnectedAccount(input: { instructorId: string; email: string }): Promise<{ accountId: string }>;
  createOnboardingLink(input: { accountId: string; refreshUrl: string; returnUrl: string; requestId: string }): Promise<{ url: string }>;
  createCheckout(input: CheckoutInput): Promise<{ sessionId: string; url: string }>;
  createTransfer(input: TransferInput): Promise<{ transferId: string; amountCents: number }>;
  createRefund(input: RefundInput): Promise<{ refundId: string; amountCents: number }>;
  reverseTransfer(input: ReversalInput): Promise<{ reversalId: string; amountCents: number }>;
}

/** Idempotency keys are derived from the booking, so a retry can never move money twice. */
export const idempotencyKeys = {
  connectAccount: (instructorId: string) => `instructor:${instructorId}:connect-account`,
  onboardingLink: (accountId: string, requestId: string) => `account:${accountId}:onboarding-link:${requestId}`,
  checkout: (bookingId: string) => `booking:${bookingId}:checkout`,
  transfer: (bookingId: string) => `booking:${bookingId}:transfer`,
  refund: (bookingId: string) => `booking:${bookingId}:refund`,
  reversal: (bookingId: string) => `booking:${bookingId}:transfer-reversal`,
};
