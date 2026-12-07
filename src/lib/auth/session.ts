import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createServerClient } from "@supabase/ssr";
import { appMode, requireEnv } from "@/lib/env";
import type { UserClaims } from "@/lib/db/session";
import { verifyLocalToken } from "./local-issuer";
import { verifySupabaseAccessToken } from "./supabase-token";
import { loadViewer } from "./load-viewer";
import type { AccountType, Viewer } from "./types";

export const LOCAL_SESSION_COOKIE = "ccx_session";

export async function supabaseServerClient() {
  const store = await cookies();
  return createServerClient(requireEnv("NEXT_PUBLIC_SUPABASE_URL"), requireEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY"), {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        try {
          list.forEach(({ name, value, options }) => store.set(name, value, options));
        } catch {
          // Server components cannot write cookies; the auth callback route refreshes them.
        }
      },
    },
  });
}

async function currentClaims(): Promise<UserClaims | null> {
  if (appMode() === "local") {
    const token = (await cookies()).get(LOCAL_SESSION_COOKIE)?.value;
    if (!token) return null;
    return verifyLocalToken(token).catch(() => null);
  }
  const supabase = await supabaseServerClient();
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return null;
  // The session cookie is only a carrier: the token is verified before its claims are used.
  return verifySupabaseAccessToken(token).catch(() => null);
}

export async function getViewer(): Promise<Viewer | null> {
  const claims = await currentClaims();
  return claims ? loadViewer(claims) : null;
}

export function homePathFor(accountType: AccountType): string {
  return accountType === "admin" ? "/admin" : accountType === "studio" ? "/studio" : "/instructor";
}

export async function requireViewer(...allowed: AccountType[]): Promise<Viewer> {
  const viewer = await getViewer();
  if (!viewer) redirect("/sign-in");
  if (allowed.length > 0 && !allowed.includes(viewer.accountType)) {
    // Signed in, but the page belongs to another role: back to their own dashboard, with the reason.
    redirect(`${homePathFor(viewer.accountType)}?error=${encodeURIComponent("Your account can't open that page.")}`);
  }
  return viewer;
}
