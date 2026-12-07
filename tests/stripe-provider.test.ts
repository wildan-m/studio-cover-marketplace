import Stripe from "stripe";
import { describe, expect, it } from "vitest";
import { ResendEmailSender } from "@/lib/email/outbox";
import { StripeConnectProvider, signStripePayload, verifyStripeEvent } from "@/lib/payments/stripe-provider";

interface Captured { method: string; url: string; headers: Headers; form: URLSearchParams }

/** Stubs Stripe at the HTTP layer: the real SDK builds and sends every request. */
function stubbedStripe(responses: Record<string, unknown>) {
  const calls: Captured[] = [];
  const fetchStub = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ method: init?.method ?? "GET", url, headers: new Headers(init?.headers as HeadersInit), form: new URLSearchParams(String(init?.body ?? "")) });
    const path = new URL(url).pathname;
    const body = responses[path];
    if (!body) return new Response(JSON.stringify({ error: { message: `No stub for ${path}` } }), { status: 404 });
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json", "Request-Id": "req_stub" } });
  }) as typeof fetch;
  const stripe = new Stripe("sk_test_stub", { httpClient: Stripe.createFetchHttpClient(fetchStub), maxNetworkRetries: 0 });
  return { provider: new StripeConnectProvider(stripe, ["whsec_stub"]), calls };
}

const BOOKING = "6f1c8a52-2c0e-4b39-9d4e-0d6b3f6c9a11";

describe("StripeConnectProvider at the HTTP level", () => {
  it("creates the payout transfer against the original charge with a booking-scoped idempotency key", async () => {
    const { provider, calls } = stubbedStripe({ "/v1/transfers": { id: "tr_123", object: "transfer", amount: 7225 } });
    const result = await provider.createTransfer({
      bookingId: BOOKING, amountCents: 7225, currency: "usd", destinationAccountId: "acct_123", transferGroup: `booking_${BOOKING}`, sourceChargeId: "ch_123", description: "Tower Class",
    });
    expect(result).toEqual({ transferId: "tr_123", amountCents: 7225 });
    const [call] = calls;
    expect(call.method).toBe("POST");
    expect(call.headers.get("idempotency-key")).toBe(`booking:${BOOKING}:transfer`);
    expect(Object.fromEntries(call.form)).toMatchObject({
      amount: "7225", currency: "usd", destination: "acct_123", transfer_group: `booking_${BOOKING}`, source_transaction: "ch_123", "metadata[booking_id]": BOOKING,
    });
  });

  it("opens Checkout with the transfer group on the payment intent", async () => {
    const { provider, calls } = stubbedStripe({ "/v1/checkout/sessions": { id: "cs_123", object: "checkout.session", url: "https://checkout.stripe.com/c/pay/cs_123" } });
    await provider.createCheckout({
      bookingId: BOOKING, amountCents: 8500, currency: "usd", description: "Cover class", transferGroup: `booking_${BOOKING}`, customerEmail: "billing@classcover.test", successUrl: "http://localhost:3410/studio", cancelUrl: "http://localhost:3410/studio",
    });
    const form = Object.fromEntries(calls[0].form);
    expect(calls[0].headers.get("idempotency-key")).toBe(`booking:${BOOKING}:checkout`);
    expect(form).toMatchObject({ mode: "payment", "payment_intent_data[transfer_group]": `booking_${BOOKING}`, "metadata[booking_id]": BOOKING, "line_items[0][price_data][unit_amount]": "8500" });
  });

  it("refunds, reverses and creates Express accounts with idempotency keys", async () => {
    const { provider, calls } = stubbedStripe({
      "/v1/refunds": { id: "re_123", object: "refund", amount: 4000 },
      "/v1/transfers/tr_123/reversals": { id: "trr_123", object: "transfer_reversal", amount: 7225 },
      "/v1/accounts": { id: "acct_new", object: "account" },
    });
    await provider.createRefund({ bookingId: BOOKING, paymentIntentId: "pi_123", amountCents: 4000, reason: "cancelled_late" });
    await provider.reverseTransfer({ bookingId: BOOKING, transferId: "tr_123", amountCents: 7225, reason: "dispute dp_1" });
    await provider.createConnectedAccount({ instructorId: "ins_1", email: "instructor1@classcover.test" });
    expect(calls.map((c) => [new URL(c.url).pathname, c.headers.get("idempotency-key")])).toEqual([
      ["/v1/refunds", `booking:${BOOKING}:refund`],
      ["/v1/transfers/tr_123/reversals", `booking:${BOOKING}:transfer-reversal`],
      ["/v1/accounts", "instructor:ins_1:connect-account"],
    ]);
    expect(Object.fromEntries(calls[0].form)).toMatchObject({ payment_intent: "pi_123", amount: "4000" });
    expect(Object.fromEntries(calls[2].form)).toMatchObject({ type: "express", "capabilities[transfers][requested]": "true" });
  });

  it("verifies webhook signatures with the SDK", () => {
    const payload = JSON.stringify({ id: "evt_1", object: "event", type: "account.updated", data: { object: {} } });
    expect(verifyStripeEvent(payload, signStripePayload(payload, "whsec_a"), "whsec_a").id).toBe("evt_1");
    expect(() => verifyStripeEvent(payload, signStripePayload(payload, "whsec_b"), "whsec_a")).toThrow();
    // Either endpoint secret (platform or connected accounts) is accepted.
    expect(verifyStripeEvent(payload, signStripePayload(payload, "whsec_b"), ["whsec_a", "whsec_b"]).id).toBe("evt_1");
  });
});

describe("ResendEmailSender", () => {
  it("sends with the outbox row as the idempotency key", async () => {
    let captured: { url: string; headers: Headers; body: unknown } | undefined;
    const sender = new ResendEmailSender("re_key", "Class Cover Exchange <team@classcover.test>", (async (url: string | URL | Request, init?: RequestInit) => {
      captured = { url: String(url), headers: new Headers(init?.headers as HeadersInit), body: JSON.parse(String(init?.body)) };
      return new Response(JSON.stringify({ id: "email_1" }), { status: 200 });
    }) as typeof fetch);
    const result = await sender.send({ id: "row-1", to: "manager1@classcover.test", subject: "Hi", template: "t", text: "Body" });
    expect(result).toEqual({ status: "sent", providerMessageId: "email_1" });
    expect(captured?.url).toBe("https://api.resend.com/emails");
    expect(captured?.headers.get("idempotency-key")).toBe("outbox:row-1");
    expect(captured?.headers.get("authorization")).toBe("Bearer re_key");
  });
});
