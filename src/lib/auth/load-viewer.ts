import { asUser, type UserClaims } from "@/lib/db/session";
import type { AccountType, Viewer } from "./types";

/** Loads the signed-in account under RLS, so it can only ever see itself. */
export async function loadViewer(claims: UserClaims): Promise<Viewer | null> {
  return asUser(claims, async (db) => {
    const profile = await db.maybeOne<{ id: string; email: string; display_name: string; account_type: AccountType }>(
      "select id, email, display_name, account_type from public.profiles where id = auth.uid()",
    );
    if (!profile) return null;
    const studios = await db.query<{ studio_id: string }>(
      "select studio_id from public.studio_members where user_id = auth.uid() order by studio_id",
    );
    const instructor = await db.maybeOne<{ id: string }>(
      "select id from public.instructors where user_id = auth.uid() and status = 'approved'",
    );
    return {
      userId: profile.id,
      email: profile.email,
      displayName: profile.display_name,
      accountType: profile.account_type,
      claims,
      studioIds: studios.map((s) => s.studio_id),
      instructorId: instructor?.id ?? null,
    };
  });
}
