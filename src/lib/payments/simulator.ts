import { createHash, randomUUID } from "node:crypto";
import { asService } from "@/lib/db/session";
import { signStripePayload } from "./stripe-provider";
import {
  idempotencyKeys,
  type CheckoutInput,
  type PaymentsProvider,
  type RefundInput,
  type ReversalInput,
  type TransferInput,
} from "./types";

type Deliver = (payload: string, signature: string) => Promise<unknown>;
type SimData = Record<string, unknown>;

const API_VERSION = "2026-11-18.endive";

/**
 * Local stand-in for Stripe Connect. Objects are stored in payments_sim.objects
 * under their idempotency key, so a retried call returns the original object, and
 * every state change is announced as a signed, Stripe-shaped webhook event that
 * goes through the production webhook handler, signature check included.
 */
export class LocalPaymentsSimulator implements PaymentsProvider {
  readonly name = "local" as const;
  private queue: string[] = [];
  private delivery: Promise<void> = Promise.resolve();

  constructor(
    readonly webhookSecret: string,
    private readonly deliver: Deliver,
    private readonly autoDeliver = true,
  ) {}

  private objectId(prefix: string, key: string): string {
    return `${prefix}_sim_${createHash("sha256").update(key).digest("hex").slice(0, 24)}`;
  }

  private async store(prefix: string, kind: string, key: string, build: (id: string) => SimData) {
    const id = this.objectId(prefix, key);
    return asService(async (db) => {
      const inserted = await db.query<{ data: SimData }>(
        `insert into payments_sim.objects (id, kind, idempotency_key, data) values ($1, $2, $3, $4)
         on conflict (idempotency_key) do nothing returning data`,
        [id, kind, key, JSON.stringify(build(id))],
      );
      if (inserted.length > 0) return { data: inserted[0].data, created: true };
      const existing = await db.one<{ data: SimData }>(
        "select data from payments_sim.objects where idempotency_key = $1",
        [key],
      );
      return { data: existing.data, created: false };
    });
  }

  private async load(id: string): Promise<SimData | null> {
    return asService(async (db) => {
      const row = await db.maybeOne<{ data: SimData }>("select data from payments_sim.objects where id = $1", [id]);
      return row?.data ?? null;
    });
  }

  private async save(id: string, data: SimData): Promise<void> {
    await asService((db) => db.query("update payments_sim.objects set data = $2 where id = $1", [id, JSON.stringify(data)]));
  }

  private emit(type: string, object: SimData): void {
    const event = {
      id: `evt_sim_${randomUUID().replace(/-/g, "")}`,
      object: "event",
      api_version: API_VERSION,
      created: Math.floor(Date.now() / 1000),
      livemode: false,
      pending_webhooks: 1,
      request: { id: null, idempotency_key: null },
      type,
      data: { object },
    };
    this.queue.push(JSON.stringify(event));
    if (this.autoDeliver) setTimeout(() => void this.flush(), 0);
  }

  get webhookSecrets(): readonly string[] {
    return [this.webhookSecret];
  }

  /** Delivers queued events in order through the webhook handler. */
  flush(): Promise<void> {
    this.delivery = this.delivery.then(async () => {
      while (this.queue.length > 0) {
        const payload = this.queue.shift() as string;
        try {
          await this.deliver(payload, signStripePayload(payload, this.webhookSecret));
        } catch (error) {
          console.error("Local payment simulator could not deliver an event", error);
        }
      }
    });
    return this.delivery;
  }

  /** Signs and delivers a stored payload again, the way Stripe retries a webhook. */
  async redeliver(payload: string): Promise<void> {
    this.queue.push(payload);
    await this.flush();
  }

  async createConnectedAccount(input: { instructorId: string; email: string }) {
    const { data } = await this.store("acct", "account", idempotencyKeys.connectAccount(input.instructorId), (id) => ({
      id,
      object: "account",
      type: "express",
      email: input.email,
      details_submitted: false,
      charges_enabled: false,
      payouts_enabled: false,
      capabilities: { transfers: "inactive" },
      requirements: {
        currently_due: ["individual.dob.day", "individual.ssn_last_4", "external_account", "tos_acceptance.date"],
        disabled_reason: "requirements.past_due",
      },
      metadata: { instructor_id: input.instructorId },
    }));
    return { accountId: String(data.id) };
  }

  async createOnboardingLink(input: { accountId: string; refreshUrl: string; returnUrl: string; requestId: string }) {
    return { url: `/local-stripe/onboarding/${input.accountId}?return=${encodeURIComponent(input.returnUrl)}` };
  }

  /** What Stripe-hosted onboarding does when the instructor finishes (or abandons) it. */
  async completeOnboarding(accountId: string, outcome: "complete" | "incomplete"): Promise<void> {
    const account = await this.load(accountId);
    if (!account) throw new Error(`Unknown simulated account ${accountId}`);
    const done = outcome === "complete";
    const updated = {
      ...account,
      details_submitted: true,
      payouts_enabled: done,
      capabilities: { transfers: done ? "active" : "pending" },
      requirements: done
        ? { currently_due: [], disabled_reason: null }
        : { currently_due: ["external_account"], disabled_reason: "requirements.past_due" },
    };
    await this.save(accountId, updated);
    this.emit("account.updated", updated);
    await this.flush();
  }

  async createCheckout(input: CheckoutInput) {
    const { data } = await this.store("cs", "checkout_session", idempotencyKeys.checkout(input.bookingId), (id) => ({
      id,
      object: "checkout.session",
      mode: "payment",
      status: "open",
      payment_status: "unpaid",
      amount_total: input.amountCents,
      currency: input.currency,
      customer_email: input.customerEmail,
      payment_intent: null,
      metadata: { booking_id: input.bookingId },
      description: input.description,
      transfer_group: input.transferGroup,
      success_url: input.successUrl,
      cancel_url: input.cancelUrl,
      url: `/local-stripe/checkout/${id}`,
    }));
    return { sessionId: String(data.id), url: String(data.url) };
  }

  async getCheckout(sessionId: string): Promise<SimData | null> {
    return this.load(sessionId);
  }

  /** What Stripe Checkout does when the studio pays (or the card is declined). */
  async completeCheckout(sessionId: string, outcome: "succeeded" | "failed"): Promise<SimData> {
    const session = await this.load(sessionId);
    if (!session) throw new Error(`Unknown simulated checkout session ${sessionId}`);
    if (session.status === "complete") return session;
    const metadata = session.metadata as Record<string, string>;
    const paymentIntentId = this.objectId("pi", `${sessionId}:payment_intent`);
    const chargeId = this.objectId("ch", `${sessionId}:charge`);
    const paymentIntent = {
      id: paymentIntentId,
      object: "payment_intent",
      amount: session.amount_total,
      amount_received: outcome === "succeeded" ? session.amount_total : 0,
      currency: session.currency,
      status: outcome === "succeeded" ? "succeeded" : "requires_payment_method",
      latest_charge: chargeId,
      transfer_group: session.transfer_group,
      metadata,
      last_payment_error: outcome === "failed" ? { code: "card_declined", message: "Your card was declined." } : null,
    };
    if (outcome === "failed") {
      this.emit("payment_intent.payment_failed", paymentIntent);
      await this.flush();
      return session;
    }
    const completed = { ...session, status: "complete", payment_status: "paid", payment_intent: paymentIntentId };
    await this.save(sessionId, completed);
    this.emit("checkout.session.completed", completed);
    this.emit("payment_intent.succeeded", paymentIntent);
    await this.flush();
    return completed;
  }

  async createTransfer(input: TransferInput) {
    const { data, created } = await this.store("tr", "transfer", idempotencyKeys.transfer(input.bookingId), (id) => ({
      id,
      object: "transfer",
      amount: input.amountCents,
      amount_reversed: 0,
      currency: input.currency,
      destination: input.destinationAccountId,
      transfer_group: input.transferGroup,
      source_transaction: input.sourceChargeId,
      description: input.description,
      metadata: { booking_id: input.bookingId },
      reversed: false,
      reversals: { object: "list", data: [] },
    }));
    if (created) this.emit("transfer.created", data);
    return { transferId: String(data.id), amountCents: Number(data.amount) };
  }

  async createRefund(input: RefundInput) {
    const { data, created } = await this.store("re", "refund", idempotencyKeys.refund(input.bookingId), (id) => ({
      id,
      object: "refund",
      amount: input.amountCents,
      currency: "usd",
      payment_intent: input.paymentIntentId,
      reason: "requested_by_customer",
      status: "succeeded",
      metadata: { booking_id: input.bookingId, cancellation: input.reason },
    }));
    if (created) this.emit("refund.created", data);
    return { refundId: String(data.id), amountCents: Number(data.amount) };
  }

  async reverseTransfer(input: ReversalInput) {
    const { data, created } = await this.store("trr", "transfer_reversal", idempotencyKeys.reversal(input.bookingId), (id) => ({
      id,
      object: "transfer_reversal",
      amount: input.amountCents,
      currency: "usd",
      transfer: input.transferId,
      metadata: { booking_id: input.bookingId, reason: input.reason },
    }));
    if (created) {
      const transfer = (await this.load(input.transferId)) ?? {
        id: input.transferId,
        object: "transfer",
        amount: input.amountCents,
        metadata: { booking_id: input.bookingId },
        reversals: { object: "list", data: [] },
      };
      const reversals = (transfer.reversals as { data: SimData[] } | undefined)?.data ?? [];
      const updated = {
        ...transfer,
        amount_reversed: Number(transfer.amount_reversed ?? 0) + input.amountCents,
        reversed: true,
        reversals: { object: "list", data: [...reversals, data] },
      };
      if (await this.load(input.transferId)) await this.save(input.transferId, updated);
      this.emit("transfer.reversed", updated);
    }
    return { reversalId: String(data.id), amountCents: Number(data.amount) };
  }

  /** What Stripe sends when a cardholder disputes the studio's payment. */
  async openDispute(chargeId: string, amountCents: number): Promise<void> {
    this.emit("charge.dispute.created", {
      id: this.objectId("dp", `${chargeId}:dispute:${randomUUID()}`),
      object: "dispute",
      amount: amountCents,
      currency: "usd",
      charge: chargeId,
      reason: "product_not_received",
      status: "needs_response",
    });
    await this.flush();
  }
}
