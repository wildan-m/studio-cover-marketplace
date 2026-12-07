"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { issueLocalToken } from "@/lib/auth/local-issuer";
import { homePathFor, LOCAL_SESSION_COOKIE, supabaseServerClient } from "@/lib/auth/session";
import { claimsFor, type AccountType } from "@/lib/auth/types";
import { asService } from "@/lib/db/session";
import { appMode, appUrl } from "@/lib/env";
import { withMessage, field } from "./helpers";

export async function signInLocal(formData: FormData) {
  if (appMode() !== "local") throw new Error("Local sign-in is disabled in hosted mode");
  const userId = field(formData, "userId");
  const user = await asService((db) =>
    db.maybeOne<{ id: string; email: string; account_type: AccountType }>("select id, email, account_type from public.profiles where id = $1", [userId]),
  );
  if (!user) redirect(withMessage("/sign-in", "error", "Unknown account"));
  const token = await issueLocalToken(claimsFor(user, "local"));
  (await cookies()).set(LOCAL_SESSION_COOKIE, token, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 12 });
  redirect(homePathFor(user.account_type));
}

export async function signInWithEmail(formData: FormData) {
  const supabase = await supabaseServerClient();
  const { error } = await supabase.auth.signInWithOtp({
    email: field(formData, "email"),
    options: { shouldCreateUser: false, emailRedirectTo: `${appUrl()}/auth/callback` },
  });
  redirect(withMessage("/sign-in", error ? "error" : "notice", error ? error.message : "Check your email for a sign-in link."));
}
