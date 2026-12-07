import { SignJWT, jwtVerify } from "jose";
import { requireEnv } from "@/lib/env";
import type { UserClaims } from "@/lib/db/session";

// Local sign-in issues tokens with the same claim shape as Supabase Auth, signed
// with LOCAL_AUTH_SECRET. Hosted mode never accepts these.
const ISSUER = "class-cover-exchange-local";

function secret(): Uint8Array {
  const value = requireEnv("LOCAL_AUTH_SECRET");
  if (value.length < 32) throw new Error("LOCAL_AUTH_SECRET must be at least 32 characters");
  return new TextEncoder().encode(value);
}

export async function issueLocalToken(claims: UserClaims, ttlSeconds = 60 * 60 * 12): Promise<string> {
  return new SignJWT({ email: claims.email, role: claims.role, app_metadata: claims.app_metadata ?? {} })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(claims.sub)
    .setAudience(claims.aud)
    .setIssuer(ISSUER)
    .setIssuedAt()
    .setExpirationTime(`${ttlSeconds}s`)
    .sign(secret());
}

export async function verifyLocalToken(token: string): Promise<UserClaims> {
  const { payload } = await jwtVerify(token, secret(), { issuer: ISSUER, audience: "authenticated" });
  if (typeof payload.sub !== "string" || typeof payload.email !== "string") {
    throw new Error("Token is missing sub or email");
  }
  return {
    sub: payload.sub,
    email: payload.email,
    role: "authenticated",
    aud: "authenticated",
    app_metadata: (payload.app_metadata as Record<string, unknown>) ?? {},
  };
}
