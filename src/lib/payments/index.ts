import { appMode, requireEnv } from "@/lib/env";
import { LocalPaymentsSimulator } from "./simulator";
import { StripeConnectProvider } from "./stripe-provider";
import type { PaymentsProvider } from "./types";

const holder = globalThis as unknown as { __ccxPayments?: PaymentsProvider };

function createLocalSimulator(): LocalPaymentsSimulator {
  return new LocalPaymentsSimulator(requireEnv("LOCAL_STRIPE_WEBHOOK_SECRET"), async (payload, signature) => {
    // Same entry point the /api/webhooks/stripe route uses.
    const { handleStripeWebhook } = await import("./webhook");
    return handleStripeWebhook(payload, signature);
  });
}

export function getPayments(): PaymentsProvider {
  holder.__ccxPayments ??= appMode() === "hosted" ? StripeConnectProvider.fromEnv() : createLocalSimulator();
  return holder.__ccxPayments;
}

/** Swaps the provider, for tests. */
export function setPayments(provider: PaymentsProvider | undefined): void {
  holder.__ccxPayments = provider;
}

export function localSimulator(): LocalPaymentsSimulator {
  const provider = getPayments();
  if (!(provider instanceof LocalPaymentsSimulator)) throw new Error("The local payment simulator is only available when APP_MODE=local");
  return provider;
}

export type { PaymentsProvider } from "./types";
