import { createClient } from "@supabase/supabase-js";
import { asService } from "@/lib/db/session";
import { appMode, appUrl, requireEnv } from "@/lib/env";

/** Returns the auth user id for an email, inviting the person when they have no account yet. */
export async function ensureAuthUser(email: string): Promise<string> {
  if (appMode() === "local") {
    return asService(async (db) => {
      const row = await db.one<{ id: string }>(
        `insert into auth.users (id, email) values (gen_random_uuid(), $1)
         on conflict (email) do update set email = excluded.email returning id`,
        [email],
      );
      return row.id;
    });
  }
  const admin = createClient(requireEnv("NEXT_PUBLIC_SUPABASE_URL"), requireEnv("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo: `${appUrl()}/auth/callback` });
  if (error) throw error;
  return data.user.id;
}
