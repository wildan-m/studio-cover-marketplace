import { handleStripeWebhook } from "@/lib/payments/webhook";

export async function POST(request: Request) {
  // The signature covers the exact bytes Stripe sent, so read the body as text.
  const result = await handleStripeWebhook(await request.text(), request.headers.get("stripe-signature"));
  return Response.json({ outcome: result.outcome, detail: result.detail }, { status: result.status });
}
