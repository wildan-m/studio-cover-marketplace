import { NextResponse, type NextRequest } from "next/server";
import { supabaseServerClient } from "@/lib/auth/session";
import { appUrl } from "@/lib/env";

/** Supabase magic-link and invite landing: exchanges the code for a session cookie. */
export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  if (code) {
    const supabase = await supabaseServerClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(`${appUrl()}/sign-in/continue`);
  }
  return NextResponse.redirect(`${appUrl()}/sign-in?error=${encodeURIComponent("That sign-in link is invalid or expired")}`);
}
