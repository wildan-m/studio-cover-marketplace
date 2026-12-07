import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import { requireEnv } from "@/lib/env";
import type { UserClaims } from "@/lib/db/session";

let jwks: ReturnType<typeof createRemoteJWKSet> | undefined;

/**
 * Verifies a Supabase Auth access token. Projects on asymmetric signing keys are
 * checked against the project's JWKS; projects still on the legacy shared secret
 * set SUPABASE_JWT_SECRET instead.
 */
export async function verifySupabaseAccessToken(token: string): Promise<UserClaims> {
  const supabaseUrl = requireEnv("NEXT_PUBLIC_SUPABASE_URL").replace(/\/$/, "");
  const options = { issuer: `${supabaseUrl}/auth/v1`, audience: "authenticated" };
  let payload: JWTPayload;
  if (process.env.SUPABASE_JWT_SECRET) {
    ({ payload } = await jwtVerify(token, new TextEncoder().encode(process.env.SUPABASE_JWT_SECRET), options));
  } else {
    jwks ??= createRemoteJWKSet(new URL(`${supabaseUrl}/auth/v1/.well-known/jwks.json`));
    ({ payload } = await jwtVerify(token, jwks, options));
  }
  if (payload.role !== "authenticated" || typeof payload.sub !== "string") {
    throw new Error("Not an authenticated user token");
  }
  return {
    sub: payload.sub,
    email: String(payload.email ?? ""),
    role: "authenticated",
    aud: "authenticated",
    app_metadata: (payload.app_metadata as Record<string, unknown>) ?? {},
  };
}
