import { asService, type Db } from "@/lib/db/session";
import { appMode, requireEnv } from "@/lib/env";

export interface OutgoingEmail {
  to: string;
  subject: string;
  template: string;
  text: string;
}

export interface EmailSender {
  readonly name: string;
  send(message: OutgoingEmail & { id: string }): Promise<{ status: "sent" | "captured"; providerMessageId: string | null }>;
}

/** Local mode: keeps the message in the outbox for the admin Outbox screen. */
export class CapturingEmailSender implements EmailSender {
  readonly name = "capture";
  async send() {
    return { status: "captured" as const, providerMessageId: null };
  }
}

/** Hosted mode: Resend's HTTP API, keyed by the outbox row so a retry never sends twice. */
export class ResendEmailSender implements EmailSender {
  readonly name = "resend";
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async send(message: OutgoingEmail & { id: string }) {
    const response = await this.fetchImpl("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": `outbox:${message.id}`,
      },
      body: JSON.stringify({ from: this.from, to: [message.to], subject: message.subject, text: message.text }),
    });
    if (!response.ok) throw new Error(`Resend returned ${response.status}: ${await response.text()}`);
    const body = (await response.json()) as { id?: string };
    return { status: "sent" as const, providerMessageId: body.id ?? null };
  }
}

const holder = globalThis as unknown as { __ccxEmail?: EmailSender };

export function getEmailSender(): EmailSender {
  holder.__ccxEmail ??=
    appMode() === "hosted"
      ? new ResendEmailSender(requireEnv("RESEND_API_KEY"), requireEnv("EMAIL_FROM"))
      : new CapturingEmailSender();
  return holder.__ccxEmail;
}

/** Queues an email inside the caller's transaction, so it is only sent if the change commits. */
export async function queueEmail(db: Db, email: OutgoingEmail): Promise<void> {
  await db.query(
    "insert into public.email_outbox (to_address, subject, template, body_text) values ($1, $2, $3, $4)",
    [email.to, email.subject, email.template, email.text],
  );
}

/** Sends queued emails. Safe to run concurrently: rows are claimed with skip locked. */
export async function dispatchOutbox(sender: EmailSender = getEmailSender()): Promise<number> {
  return asService(async (db) => {
    const rows = await db.query<{ id: string; to_address: string; subject: string; template: string; body_text: string }>(
      `select id, to_address, subject, template, body_text from public.email_outbox
       where status = 'queued' order by created_at limit 25 for update skip locked`,
    );
    for (const row of rows) {
      try {
        const result = await sender.send({ id: row.id, to: row.to_address, subject: row.subject, template: row.template, text: row.body_text });
        await db.query(
          "update public.email_outbox set status = $2, provider_message_id = $3, sent_at = now(), error = null where id = $1",
          [row.id, result.status, result.providerMessageId],
        );
      } catch (error) {
        await db.query("update public.email_outbox set status = 'failed', error = $2 where id = $1", [
          row.id,
          error instanceof Error ? error.message : String(error),
        ]);
      }
    }
    return rows.length;
  });
}
