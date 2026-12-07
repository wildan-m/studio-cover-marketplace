import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { LOCAL_SESSION_COOKIE, supabaseServerClient } from "@/lib/auth/session";
import { appMode, appUrl } from "@/lib/env";

export async function POST() {
  if (appMode() === "local") {
    (await cookies()).delete(LOCAL_SESSION_COOKIE);
  } else {
    await (await supabaseServerClient()).auth.signOut();
  }
  return NextResponse.redirect(`${appUrl()}/`, { status: 303 });
}
