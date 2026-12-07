/**
 * Runtime configuration. APP_MODE is the single switch between the self-contained
 * local stack (embedded Postgres, local token issuer, payment and e-signature
 * simulators, captured email) and the hosted stack (Supabase Postgres and Auth,
 * Stripe Connect, DocuSign, Resend).
 */
export type AppMode = "local" | "hosted";

export function appMode(): AppMode {
  const mode = process.env.APP_MODE ?? "local";
  if (mode !== "local" && mode !== "hosted") {
    throw new Error(`APP_MODE must be "local" or "hosted", got "${mode}"`);
  }
  return mode;
}

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable ${name}`);
  return value;
}

export function appUrl(): string {
  return (process.env.APP_URL ?? "http://localhost:3410").replace(/\/$/, "");
}

export const PLATFORM_CURRENCY = "usd";
