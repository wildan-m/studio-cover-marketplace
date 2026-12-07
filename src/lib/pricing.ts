/** Platform fee kept on every payout, in basis points of the amount paid out. */
export const PLATFORM_FEE_BPS = 1500;
/** Cancellations inside this window before the class start are late. */
export const LATE_CANCELLATION_HOURS = 24;
/** Share of the class fee that still goes to the instructor on a late cancellation. */
export const LATE_CANCELLATION_SHARE_BPS = 5000;

export function platformFee(amountCents: number): number {
  return Math.round((amountCents * PLATFORM_FEE_BPS) / 10_000);
}

export function payoutSplit(amountCents: number): { platformFeeCents: number; instructorCents: number } {
  const platformFeeCents = platformFee(amountCents);
  return { platformFeeCents, instructorCents: amountCents - platformFeeCents };
}

export interface CancellationQuote {
  kind: "full_refund" | "late";
  refundCents: number;
  lateFeeCents: number;
  instructorCents: number;
  platformFeeCents: number;
}

export function cancellationQuote(feeCents: number, startsAt: Date, now: Date = new Date()): CancellationQuote {
  const hoursBefore = (startsAt.getTime() - now.getTime()) / 3_600_000;
  if (hoursBefore >= LATE_CANCELLATION_HOURS) {
    return { kind: "full_refund", refundCents: feeCents, lateFeeCents: 0, instructorCents: 0, platformFeeCents: 0 };
  }
  const lateFeeCents = Math.round((feeCents * LATE_CANCELLATION_SHARE_BPS) / 10_000);
  const { platformFeeCents, instructorCents } = payoutSplit(lateFeeCents);
  return { kind: "late", refundCents: feeCents - lateFeeCents, lateFeeCents, instructorCents, platformFeeCents };
}
