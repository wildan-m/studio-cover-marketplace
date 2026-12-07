import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { appMode, requireEnv } from "@/lib/env";

/**
 * Sends the contractor agreement for signature. Completion arrives later as a
 * webhook in DocuSign Connect's JSON format, signed with HMAC-SHA256 in the
 * X-DocuSign-Signature-1 header. The local provider uses the same format.
 */
export interface AgreementProvider {
  readonly name: "docusign" | "local";
  sendAgreement(input: { applicationId: string; signerName: string; signerEmail: string }): Promise<{ envelopeId: string; signingUrl: string | null }>;
}

export interface ConnectEvent {
  event: "envelope-sent" | "envelope-completed" | "envelope-declined" | "envelope-voided" | string;
  apiVersion: string;
  generatedDateTime: string;
  data: { accountId: string; envelopeId: string; envelopeSummary?: { status: string; completedDateTime?: string } };
}

export function signConnectPayload(rawBody: string, secret: string): string {
  return createHmac("sha256", secret).update(rawBody).digest("base64");
}

export function verifyConnectSignature(rawBody: string, signature: string | null, secret: string): boolean {
  if (!signature) return false;
  const expected = Buffer.from(signConnectPayload(rawBody, secret));
  const received = Buffer.from(signature);
  return expected.length === received.length && timingSafeEqual(expected, received);
}

export class LocalAgreementProvider implements AgreementProvider {
  readonly name = "local" as const;
  async sendAgreement() {
    const envelopeId = `env_local_${randomUUID()}`;
    return { envelopeId, signingUrl: `/local-esign/${envelopeId}` };
  }
}

/** DocuSign eSignature REST API: one envelope per applicant from a stored template. */
export class DocuSignAgreementProvider implements AgreementProvider {
  readonly name = "docusign" as const;
  constructor(
    private readonly config: { baseUri: string; accountId: string; accessToken: string; templateId: string },
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async sendAgreement(input: { applicationId: string; signerName: string; signerEmail: string }) {
    const response = await this.fetchImpl(`${this.config.baseUri}/restapi/v2.1/accounts/${this.config.accountId}/envelopes`, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.config.accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        templateId: this.config.templateId,
        templateRoles: [{ roleName: "Contractor", name: input.signerName, email: input.signerEmail }],
        customFields: { textCustomFields: [{ name: "application_id", value: input.applicationId, show: "false" }] },
        status: "sent",
      }),
    });
    if (!response.ok) throw new Error(`DocuSign returned ${response.status}: ${await response.text()}`);
    const body = (await response.json()) as { envelopeId: string };
    return { envelopeId: body.envelopeId, signingUrl: null };
  }
}

const holder = globalThis as unknown as { __ccxAgreements?: AgreementProvider };

export function getAgreementProvider(): AgreementProvider {
  holder.__ccxAgreements ??=
    appMode() === "hosted"
      ? new DocuSignAgreementProvider({
          baseUri: requireEnv("DOCUSIGN_BASE_URI"),
          accountId: requireEnv("DOCUSIGN_ACCOUNT_ID"),
          accessToken: requireEnv("DOCUSIGN_ACCESS_TOKEN"),
          templateId: requireEnv("DOCUSIGN_TEMPLATE_ID"),
        })
      : new LocalAgreementProvider();
  return holder.__ccxAgreements;
}
