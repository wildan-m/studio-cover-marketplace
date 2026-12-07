import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closePool } from "@/lib/db/pool";
import { signConnectPayload } from "@/lib/esign/provider";
import { handleEsignWebhook } from "@/lib/esign/webhook";
import { handleIntakeWebhook, signTallyPayload } from "@/lib/intake/tally";
import { setPayments } from "@/lib/payments";
import { LocalPaymentsSimulator } from "@/lib/payments/simulator";
import { signStripePayload } from "@/lib/payments/stripe-provider";
import { handleStripeWebhook } from "@/lib/payments/webhook";
import { resetDatabase, sql } from "./helpers/db";

const STRIPE_SECRET = process.env.LOCAL_STRIPE_WEBHOOK_SECRET as string;

function stripeEvent(id: string, type = "customer.created") {
  return JSON.stringify({ id, object: "event", type, api_version: "2026-11-18.endive", created: Math.floor(Date.now() / 1000), data: { object: { id: "cus_1", object: "customer" } } });
}

function tallySubmission(eventId: string, submissionId: string) {
  return JSON.stringify({
    eventId,
    eventType: "FORM_RESPONSE",
    createdAt: new Date().toISOString(),
    data: {
      responseId: submissionId,
      submissionId,
      formId: "form_1",
      formName: "Instructor application",
      fields: [
        { key: "q1", label: "Full name", type: "INPUT_TEXT", value: "Test Applicant 9" },
        { key: "q2", label: "Email", type: "INPUT_EMAIL", value: "applicant9@classcover.test" },
        { key: "q3", label: "City", type: "INPUT_TEXT", value: "Portland, OR" },
        { key: "q4", label: "Disciplines", type: "CHECKBOXES", value: ["opt_a", "opt_b"], options: [{ id: "opt_a", text: "Barre" }, { id: "opt_b", text: "Mat Pilates" }] },
        { key: "q5", label: "Certifications", type: "TEXTAREA", value: "Barre instructor certification, CPR and AED" },
        { key: "q6", label: "Years teaching", type: "INPUT_NUMBER", value: 4 },
      ],
    },
  });
}

describe("webhook signature checks", () => {
  beforeAll(async () => {
    await resetDatabase();
    setPayments(new LocalPaymentsSimulator(STRIPE_SECRET, async () => undefined, false));
  });
  afterAll(async () => {
    setPayments(undefined);
    await closePool();
  });

  describe("Stripe", () => {
    it("accepts a correctly signed event", async () => {
      const body = stripeEvent("evt_sig_ok");
      const result = await handleStripeWebhook(body, signStripePayload(body, STRIPE_SECRET));
      expect(result).toMatchObject({ status: 200, outcome: "ignored" });
    });

    it("rejects a tampered body, a wrong secret, a stale timestamp and a missing header", async () => {
      const body = stripeEvent("evt_sig_bad");
      const tampered = await handleStripeWebhook(body.replace("cus_1", "cus_2"), signStripePayload(body, STRIPE_SECRET));
      const wrongSecret = await handleStripeWebhook(body, signStripePayload(body, "whsec_someone_else"));
      const stale = await handleStripeWebhook(body, signStripePayload(body, STRIPE_SECRET, Math.floor(Date.now() / 1000) - 3600));
      const missing = await handleStripeWebhook(body, null);
      for (const result of [tampered, wrongSecret, stale, missing]) expect(result).toMatchObject({ status: 400, outcome: "rejected" });
      const [row] = await sql<{ n: string }>("select count(*) as n from public.processed_events where event_id = 'evt_sig_bad'");
      expect(Number(row.n)).toBe(0);
    });
  });

  describe("application form intake", () => {
    it("records a signed submission once", async () => {
      const body = tallySubmission("tally_evt_1", "sub_1");
      const first = await handleIntakeWebhook(body, signTallyPayload(body, process.env.INTAKE_SIGNING_SECRET as string));
      expect(first).toMatchObject({ status: 200, outcome: "processed" });
      const [application] = await sql<{ disciplines: string[]; certifications: string[]; status: string }>(
        "select disciplines, certifications, status from public.instructor_applications where source_submission_id = 'sub_1'",
      );
      expect(application).toEqual({ disciplines: ["Barre", "Mat Pilates"], certifications: ["Barre instructor certification", "CPR and AED"], status: "received" });

      const replay = await handleIntakeWebhook(body, signTallyPayload(body, process.env.INTAKE_SIGNING_SECRET as string));
      expect(replay.outcome).toBe("duplicate");
      const resent = tallySubmission("tally_evt_2", "sub_1");
      const second = await handleIntakeWebhook(resent, signTallyPayload(resent, process.env.INTAKE_SIGNING_SECRET as string));
      expect(second).toMatchObject({ outcome: "duplicate", detail: "Submission already on file" });
    });

    it("rejects an unsigned or wrongly signed submission", async () => {
      const body = tallySubmission("tally_evt_3", "sub_3");
      expect((await handleIntakeWebhook(body, null)).status).toBe(401);
      expect((await handleIntakeWebhook(body, signTallyPayload(body, "not-the-secret"))).status).toBe(401);
    });
  });

  describe("e-signature", () => {
    const completed = JSON.stringify({
      event: "envelope-completed",
      apiVersion: "v2.1",
      generatedDateTime: new Date().toISOString(),
      data: { accountId: "acc_1", envelopeId: "env_local_seed_applicant_2", envelopeSummary: { status: "completed" } },
    });

    it("rejects a bad signature", async () => {
      expect((await handleEsignWebhook(completed, signConnectPayload(completed, "wrong"))).status).toBe(401);
    });

    it("marks the agreement signed once", async () => {
      const signature = signConnectPayload(completed, process.env.ESIGN_WEBHOOK_SECRET as string);
      expect(await handleEsignWebhook(completed, signature)).toMatchObject({ status: 200, outcome: "processed" });
      expect((await handleEsignWebhook(completed, signature)).outcome).toBe("duplicate");
      const [application] = await sql<{ status: string }>("select status from public.instructor_applications where email = 'applicant2@classcover.test'");
      expect(application.status).toBe("agreement_signed");
    });
  });
});
