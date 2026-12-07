import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { getViewer } from "@/lib/auth/session";
import { appMode } from "@/lib/env";
import "./globals.css";

export const metadata: Metadata = {
  title: "Class Cover Exchange",
  description: "Book vetted substitute instructors for Pilates, yoga and cycling classes, with payouts handled for you.",
};

const NAV: Record<string, { href: string; label: string }[]> = {
  studio: [{ href: "/studio", label: "Studio" }],
  instructor: [{ href: "/instructor", label: "Dashboard" }],
  admin: [
    { href: "/admin", label: "Overview" },
    { href: "/admin/applications", label: "Applications" },
    { href: "/admin/matches", label: "Matches" },
    { href: "/admin/ledger", label: "Ledger" },
    { href: "/admin/webhooks", label: "Webhooks" },
    { href: "/admin/outbox", label: "Outbox" },
  ],
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const viewer = await getViewer();
  return (
    <html lang="en">
      <body className="min-h-screen font-sans antialiased">
        <header className="border-b border-stone-200 bg-white">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-6 py-3">
            <div className="flex items-center gap-6">
              <Link href="/" className="flex items-center gap-2 text-base font-semibold text-stone-900">
                <span className="inline-block h-6 w-6 rounded-md bg-brand-600" aria-hidden />
                Class Cover Exchange
              </Link>
              <nav className="flex gap-4 text-sm text-stone-600">
                {(viewer ? NAV[viewer.accountType] : []).map((item) => (
                  <Link key={item.href} href={item.href} className="hover:text-stone-900">{item.label}</Link>
                ))}
              </nav>
            </div>
            <div className="flex items-center gap-3 text-sm">
              {appMode() === "local" ? <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">Local mode</span> : null}
              {viewer ? (
                <>
                  <span className="text-stone-600">{viewer.displayName}</span>
                  <form action="/sign-out" method="post">
                    <button className="rounded-lg px-2 py-1 text-stone-600 ring-1 ring-stone-300 hover:bg-stone-50" type="submit">Sign out</button>
                  </form>
                </>
              ) : (
                <Link href="/sign-in" className="rounded-lg bg-brand-600 px-3 py-1.5 font-medium text-white hover:bg-brand-700">Sign in</Link>
              )}
            </div>
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-6 py-8">{children}</main>
      </body>
    </html>
  );
}
