import type { UserClaims } from "@/lib/db/session";

export type AccountType = "studio" | "instructor" | "admin";

export interface Viewer {
  userId: string;
  email: string;
  displayName: string;
  accountType: AccountType;
  claims: UserClaims;
  studioIds: string[];
  instructorId: string | null;
}

export function claimsFor(user: { id: string; email: string }, provider = "local"): UserClaims {
  return {
    sub: user.id,
    email: user.email,
    role: "authenticated",
    aud: "authenticated",
    app_metadata: { provider },
  };
}
