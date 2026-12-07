import Link from "next/link";
import { Card, Notice, PageHeader, Stat } from "@/components/ui";
import { requireViewer } from "@/lib/auth/session";
import { asUser } from "@/lib/db/session";
import { countOf, money } from "@/lib/format";

export default async function AdminOverview({ searchParams }: { searchParams: Promise<{ notice?: string; error?: string }> }) {
  const { notice, error } = await searchParams;
  const viewer = await requireViewer("admin");
  const stats = await asUser(viewer.claims, (db) =>
    db.one<{ to_review: number; ready: number; unmatched: number; held: number; holds: number; fees: number; volume: number; failed: number }>(
      `select
         (select count(*) from public.instructor_applications where status in ('received', 'agreement_sent'))::int as to_review,
         (select count(*) from public.instructor_applications where status = 'agreement_signed')::int as ready,
         (select count(*) from public.covers where status = 'open' and starts_at < now() + interval '72 hours')::int as unmatched,
         (select coalesce(sum(fee_cents), 0) from public.bookings where status = 'funds_held')::int as held,
         (select count(*) from public.bookings where payout_hold_reason is not null and status in ('taught', 'funds_held'))::int as holds,
         (select coalesce(sum(amount_cents), 0) from public.ledger_entries where kind = 'platform_fee')::int as fees,
         (select coalesce(sum(amount_cents), 0) from public.ledger_entries where kind = 'charge')::int as volume,
         (select count(*) from public.webhook_log where outcome in ('failed', 'rejected'))::int as failed`,
    ),
  );
  const links = [
    { href: "/admin/applications", title: "Applications", text: `${stats.to_review} in review, ${stats.ready} signed and ready to approve` },
    { href: "/admin/matches", title: "Matches", text: `${stats.unmatched} open covers start within 72 hours` },
    { href: "/admin/ledger", title: "Ledger", text: `${countOf(stats.holds, "payout")} on hold` },
    { href: "/admin/webhooks", title: "Webhook log", text: `${stats.failed} rejected or failed deliveries` },
    { href: "/admin/outbox", title: "Email outbox", text: "Every transactional email the platform sent" },
  ];
  return (
    <div>
      <PageHeader title="Platform overview" subtitle="Applications, matching and money movement across all studios." />
      <Notice notice={notice} error={error} />
      <div className="mb-6 grid gap-4 md:grid-cols-4">
        <Stat label="Payment volume" value={money(stats.volume)} />
        <Stat label="Platform fees" value={money(stats.fees)} />
        <Stat label="Funds held" value={money(stats.held)} hint="Awaiting taught classes" />
        <Stat label="Payouts on hold" value={stats.holds} />
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        {links.map((l) => (
          <Link key={l.href} href={l.href}>
            <Card title={l.title}><p className="text-sm text-stone-600">{l.text}</p></Card>
          </Link>
        ))}
      </div>
    </div>
  );
}
