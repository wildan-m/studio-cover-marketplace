import { createHmac, timingSafeEqual } from "node:crypto";
import { asService } from "@/lib/db/session";
import { dispatchOutbox, queueEmail } from "@/lib/email/outbox";
import { requireEnv } from "@/lib/env";
import { errorMessage, logWebhook, type WebhookResult } from "@/lib/webhooks/log";

/** Tally signs the raw body with HMAC-SHA256 and sends it base64 encoded in Tally-Signature. */
export function signTallyPayload(rawBody: string, secret: string): string {
  return createHmac("sha256", secret).update(rawBody).digest("base64");
}

export function verifyTallySignature(rawBody: string, signature: string | null, secret: string): boolean {
  if (!signature) return false;
  const expected = Buffer.from(signTallyPayload(rawBody, secret));
  const received = Buffer.from(signature);
  return expected.length === received.length && timingSafeEqual(expected, received);
}

interface TallyField {
  key: string;
  label: string;
  type: string;
  value: unknown;
  options?: { id: string; text: string }[];
}

export interface TallyFormResponse {
  eventId: string;
  eventType: string;
  createdAt: string;
  data: { responseId: string; submissionId: string; formId: string; formName: string; fields: TallyField[] };
}

function fieldValue(fields: TallyField[], label: string): string | string[] | number | null {
  const field = fields.find((f) => f.label.toLowerCase() === label.toLowerCase());
  if (!field || field.value === null || field.value === undefined) return null;
  if (Array.isArray(field.value)) {
    // Choice fields carry option ids; map them back to the option text.
    return field.value.map((v) => field.options?.find((o) => o.id === v)?.text ?? String(v));
  }
  return field.value as string | number;
}

const asText = (value: unknown) => (Array.isArray(value) ? value.join(", ") : value === null ? "" : String(value)).trim();
const asList = (value: unknown) =>
  (Array.isArray(value) ? value.map(String) : asText(value).split(/[,\n]/)).map((s) => s.trim()).filter(Boolean);

export function parseApplication(payload: TallyFormResponse) {
  const fields = payload.data.fields;
  const application = {
    submissionId: payload.data.submissionId,
    fullName: asText(fieldValue(fields, "Full name")),
    email: asText(fieldValue(fields, "Email")).toLowerCase(),
    city: asText(fieldValue(fields, "City")),
    disciplines: asList(fieldValue(fields, "Disciplines")),
    certifications: asList(fieldValue(fields, "Certifications")),
    yearsTeaching: Number(fieldValue(fields, "Years teaching") ?? 0) || 0,
    bio: asText(fieldValue(fields, "About you")),
  };
  if (!application.fullName || !application.email.includes("@") || application.disciplines.length === 0) {
    throw new Error("Submission is missing name, email or disciplines");
  }
  return application;
}

/** Instructor application form webhook (Tally). */
export async function handleIntakeWebhook(rawBody: string, signature: string | null): Promise<WebhookResult> {
  if (!verifyTallySignature(rawBody, signature, requireEnv("INTAKE_SIGNING_SECRET"))) {
    await logWebhook({ provider: "tally", outcome: "rejected", detail: "Signature check failed" });
    return { status: 401, outcome: "rejected", detail: "Signature check failed" };
  }
  let payload: TallyFormResponse;
  try {
    payload = JSON.parse(rawBody) as TallyFormResponse;
  } catch {
    await logWebhook({ provider: "tally", outcome: "rejected", detail: "Body is not JSON" });
    return { status: 400, outcome: "rejected", detail: "Body is not JSON" };
  }
  try {
    const { outcome, detail } = await asService(async (db) => {
      const fresh = await db.query(
        "insert into public.processed_events (provider, event_id, event_type) values ('tally', $1, $2) on conflict do nothing returning event_id",
        [payload.eventId, payload.eventType],
      );
      if (fresh.length === 0) return { outcome: "duplicate" as const, detail: "Already processed; skipped" };
      if (payload.eventType !== "FORM_RESPONSE") return { outcome: "ignored" as const, detail: `Event ${payload.eventType} not used` };
      const application = parseApplication(payload);
      const inserted = await db.query<{ id: string }>(
        `insert into public.instructor_applications
           (source, source_submission_id, full_name, email, city, disciplines, certifications, years_teaching, bio)
         values ('tally', $1, $2, $3, $4, $5, $6, $7, $8)
         on conflict (source, source_submission_id) do nothing returning id`,
        [application.submissionId, application.fullName, application.email, application.city, application.disciplines,
          application.certifications, application.yearsTeaching, application.bio],
      );
      if (inserted.length === 0) return { outcome: "duplicate" as const, detail: "Submission already on file" };
      await queueEmail(db, {
        to: application.email,
        subject: "We received your instructor application",
        template: "application_received",
        text: `Thanks ${application.fullName}. Our team reviews certifications within two business days. If everything checks out we will send your contractor agreement to sign.`,
      });
      return { outcome: "processed" as const, detail: `Application ${inserted[0].id} from ${application.fullName}` };
    });
    await logWebhook({ provider: "tally", eventId: payload.eventId, eventType: payload.eventType, outcome, detail, payload });
    await dispatchOutbox();
    return { status: 200, outcome, detail, eventId: payload.eventId };
  } catch (error) {
    const detail = errorMessage(error);
    await logWebhook({ provider: "tally", eventId: payload.eventId, eventType: payload.eventType, outcome: "failed", detail, payload });
    return { status: 422, outcome: "failed", detail };
  }
}
