import { asService } from "@/lib/db/session";
import { dispatchOutbox, queueEmail } from "@/lib/email/outbox";
import { requireEnv } from "@/lib/env";
import { errorMessage, logWebhook, type WebhookResult } from "@/lib/webhooks/log";
import { verifyConnectSignature, type ConnectEvent } from "./provider";

const STATUS_BY_EVENT: Record<string, string> = {
  "envelope-completed": "completed",
  "envelope-declined": "declined",
  "envelope-voided": "voided",
};

export async function handleEsignWebhook(rawBody: string, signature: string | null): Promise<WebhookResult> {
  if (!verifyConnectSignature(rawBody, signature, requireEnv("ESIGN_WEBHOOK_SECRET"))) {
    await logWebhook({ provider: "esign", outcome: "rejected", detail: "Signature check failed" });
    return { status: 401, outcome: "rejected", detail: "Signature check failed" };
  }
  let payload: ConnectEvent;
  try {
    payload = JSON.parse(rawBody) as ConnectEvent;
  } catch {
    await logWebhook({ provider: "esign", outcome: "rejected", detail: "Body is not JSON" });
    return { status: 400, outcome: "rejected", detail: "Body is not JSON" };
  }
  const eventId = `${payload.data?.envelopeId}:${payload.event}`;
  try {
    const { outcome, detail } = await asService(async (db) => {
      const fresh = await db.query(
        "insert into public.processed_events (provider, event_id, event_type) values ('esign', $1, $2) on conflict do nothing returning event_id",
        [eventId, payload.event],
      );
      if (fresh.length === 0) return { outcome: "duplicate" as const, detail: "Already processed; skipped" };
      const status = STATUS_BY_EVENT[payload.event];
      if (!status) return { outcome: "ignored" as const, detail: `Event ${payload.event} not used` };
      const envelope = await db.maybeOne<{ application_id: string }>(
        `update public.agreement_envelopes set status = $2, completed_at = case when $2 = 'completed' then now() else completed_at end
         where envelope_id = $1 returning application_id`,
        [payload.data.envelopeId, status],
      );
      if (!envelope) return { outcome: "ignored" as const, detail: `Unknown envelope ${payload.data.envelopeId}` };
      if (status === "completed") {
        const application = await db.maybeOne<{ full_name: string }>(
          `update public.instructor_applications set status = 'agreement_signed'
           where id = $1 and status = 'agreement_sent' returning full_name`,
          [envelope.application_id],
        );
        const admins = await db.query<{ email: string }>("select email from public.profiles where account_type = 'admin'");
        for (const admin of admins) {
          await queueEmail(db, {
            to: admin.email,
            subject: "Contractor agreement signed",
            template: "agreement_signed_admin",
            text: `${application?.full_name ?? "An applicant"} signed the contractor agreement and is ready for approval.`,
          });
        }
      }
      return { outcome: "processed" as const, detail: `Envelope ${payload.data.envelopeId} ${status}` };
    });
    await logWebhook({ provider: "esign", eventId, eventType: payload.event, outcome, detail, payload });
    await dispatchOutbox();
    return { status: 200, outcome, detail, eventId };
  } catch (error) {
    const detail = errorMessage(error);
    await logWebhook({ provider: "esign", eventId, eventType: payload.event, outcome: "failed", detail, payload });
    return { status: 500, outcome: "failed", detail };
  }
}
