"use server";

import { randomUUID } from "node:crypto";
import { signConnectPayload } from "@/lib/esign/provider";
import { handleEsignWebhook } from "@/lib/esign/webhook";
import { requireEnv } from "@/lib/env";
import { handleIntakeWebhook, signTallyPayload } from "@/lib/intake/tally";
import { localSimulator } from "@/lib/payments";
import { attempt, field } from "./helpers";

export async function completeCheckoutAction(formData: FormData) {
  const sessionId = field(formData, "sessionId");
  const outcome = field(formData, "outcome") === "failed" ? "failed" : "succeeded";
  await attempt(`/local-stripe/checkout/${sessionId}`, async () => {
    const session = await localSimulator().completeCheckout(sessionId, outcome);
    if (outcome === "failed") return "The card was declined. Nothing was charged.";
    return { redirectTo: String(session.success_url) };
  });
}

export async function completeOnboardingAction(formData: FormData) {
  const accountId = field(formData, "accountId");
  const outcome = field(formData, "outcome") === "incomplete" ? "incomplete" : "complete";
  await attempt(`/local-stripe/onboarding/${accountId}`, async () => {
    await localSimulator().completeOnboarding(accountId, outcome);
    return { redirectTo: field(formData, "returnTo") || "/instructor" };
  });
}

/** Plays the signing service: posts a signed "envelope-completed" event to the e-signature webhook handler. */
export async function signAgreementAction(formData: FormData) {
  const envelopeId = field(formData, "envelopeId");
  await attempt(`/local-esign/${envelopeId}`, async () => {
    const body = JSON.stringify({
      event: "envelope-completed",
      apiVersion: "v2.1",
      generatedDateTime: new Date().toISOString(),
      data: { accountId: "local", envelopeId, envelopeSummary: { status: "completed", completedDateTime: new Date().toISOString() } },
    });
    const result = await handleEsignWebhook(body, signConnectPayload(body, requireEnv("ESIGN_WEBHOOK_SECRET")));
    if (result.status !== 200) throw new Error(result.detail);
    return "Agreement signed. You will hear from the team shortly.";
  });
}

/** Plays the form provider: posts a signed Tally-format submission to the intake webhook handler. */
export async function submitApplicationAction(formData: FormData) {
  await attempt("/apply", async () => {
    const submissionId = randomUUID();
    const value = (name: string) => field(formData, name).trim();
    const body = JSON.stringify({
      eventId: randomUUID(),
      eventType: "FORM_RESPONSE",
      createdAt: new Date().toISOString(),
      data: {
        responseId: submissionId,
        submissionId,
        formId: "local-instructor-application",
        formName: "Instructor application",
        fields: [
          { key: "question_name", label: "Full name", type: "INPUT_TEXT", value: value("fullName") },
          { key: "question_email", label: "Email", type: "INPUT_EMAIL", value: value("email") },
          { key: "question_city", label: "City", type: "INPUT_TEXT", value: value("city") },
          { key: "question_disciplines", label: "Disciplines", type: "CHECKBOXES", value: formData.getAll("disciplines").map(String) },
          { key: "question_certs", label: "Certifications", type: "TEXTAREA", value: value("certifications") },
          { key: "question_years", label: "Years teaching", type: "INPUT_NUMBER", value: Number(value("yearsTeaching") || 0) },
          { key: "question_about", label: "About you", type: "TEXTAREA", value: value("bio") },
        ],
      },
    });
    const result = await handleIntakeWebhook(body, signTallyPayload(body, requireEnv("INTAKE_SIGNING_SECRET")));
    if (result.status !== 200) throw new Error(result.detail);
    return "Application received. Check your email for next steps.";
  });
}
