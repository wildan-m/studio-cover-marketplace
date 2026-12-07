import { describe, expect, it } from "vitest";
import { cancellationQuote, payoutSplit, platformFee } from "@/lib/pricing";

describe("pricing", () => {
  it("keeps a 15% platform fee on payouts", () => {
    expect(platformFee(8500)).toBe(1275);
    expect(payoutSplit(8500)).toEqual({ platformFeeCents: 1275, instructorCents: 7225 });
  });

  it("refunds in full at exactly 24 hours before the class", () => {
    const now = new Date("2026-12-10T10:00:00Z");
    const quote = cancellationQuote(8000, new Date("2026-12-11T10:00:00Z"), now);
    expect(quote).toEqual({ kind: "full_refund", refundCents: 8000, lateFeeCents: 0, instructorCents: 0, platformFeeCents: 0 });
  });

  it("splits a late cancellation between refund, instructor and platform", () => {
    const now = new Date("2026-12-10T10:01:00Z");
    const quote = cancellationQuote(8000, new Date("2026-12-11T10:00:00Z"), now);
    expect(quote).toEqual({ kind: "late", refundCents: 4000, lateFeeCents: 4000, instructorCents: 3400, platformFeeCents: 600 });
    expect(quote.refundCents + quote.instructorCents + quote.platformFeeCents).toBe(8000);
  });
});
