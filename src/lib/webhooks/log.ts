import { asService } from "@/lib/db/session";

export type WebhookOutcome = "processed" | "duplicate" | "ignored" | "rejected" | "failed";

export interface WebhookResult {
  status: number;
  outcome: WebhookOutcome;
  detail: string;
  eventId?: string;
}

export async function logWebhook(entry: {
  provider: string;
  outcome: WebhookOutcome;
  detail: string;
  eventId?: string | null;
  eventType?: string | null;
  payload?: unknown;
}): Promise<void> {
  await asService((db) =>
    db.query(
      "insert into public.webhook_log (provider, event_id, event_type, outcome, detail, payload) values ($1, $2, $3, $4, $5, $6)",
      [entry.provider, entry.eventId ?? null, entry.eventType ?? null, entry.outcome, entry.detail.slice(0, 500), entry.payload === undefined ? null : JSON.stringify(entry.payload)],
    ),
  );
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
