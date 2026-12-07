import type { Db } from "@/lib/db/session";

export type LedgerKind = "charge" | "refund" | "transfer" | "transfer_reversal" | "platform_fee";

export interface LedgerEntry {
  bookingId: string;
  studioId: string;
  instructorId: string | null;
  kind: LedgerKind;
  amountCents: number;
  externalRef: string;
  memo: string;
}

/**
 * Records one money movement. external_ref is the Stripe object that moved the
 * money, so the API-response path and the webhook path can both record it and
 * only the first write lands.
 */
export async function recordLedger(db: Db, entry: LedgerEntry): Promise<boolean> {
  if (entry.amountCents <= 0) return false;
  const rows = await db.query(
    `insert into public.ledger_entries (booking_id, studio_id, instructor_id, kind, amount_cents, external_ref, memo)
     values ($1, $2, $3, $4, $5, $6, $7)
     on conflict (external_ref) do nothing returning id`,
    [entry.bookingId, entry.studioId, entry.instructorId, entry.kind, entry.amountCents, entry.externalRef, entry.memo],
  );
  return rows.length === 1;
}

export const platformFeeRef = (transferId: string) => `platform_fee:${transferId}`;
