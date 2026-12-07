import Link from "next/link";
import { applyAction, setupPayoutsAction, withdrawAction } from "@/app/actions/instructor";
import { Badge, Button, Card, Empty, Notice, PageHeader, Stat, inputClass, td, th } from "@/components/ui";
import { requireViewer } from "@/lib/auth/session";
import { asUser } from "@/lib/db/session";
import { countOf, money, shortDate, when } from "@/lib/format";
import { payoutSplit } from "@/lib/pricing";

interface PayoutAccount { stripe_account_id: string; details_submitted: boolean; transfers_active: boolean; payouts_enabled: boolean; requirements_due: string[] }
interface OpenCover { id: string; title: string; discipline: string; starts_at: Date; duration_minutes: number; fee_cents: number; notes: string; studio_name: string; neighbourhood: string; timezone: string; applied: boolean }
interface MyApplication { id: string; status: string; title: string; starts_at: Date; studio_name: string; timezone: string }
interface MyBooking { id: string; status: string; fee_cents: number; instructor_paid_cents: number; payout_hold_reason: string | null; title: string; starts_at: Date; studio_name: string; timezone: string }
interface LedgerRow { id: number; kind: string; amount_cents: number; external_ref: string; memo: string; created_at: Date }

export default async function InstructorDashboard({ searchParams }: { searchParams: Promise<{ notice?: string; error?: string }> }) {
  const { notice, error } = await searchParams;
  const viewer = await requireViewer("instructor");
  const me = viewer.instructorId;
  const data = await asUser(viewer.claims, async (db) => {
    const profile = await db.one<{ slug: string; headline: string }>("select slug, headline from public.instructors where user_id = auth.uid()");
    const account = await db.maybeOne<PayoutAccount>("select stripe_account_id, details_submitted, transfers_active, payouts_enabled, requirements_due from public.instructor_payout_accounts");
    const covers = await db.query<OpenCover>(
      `select c.id, c.title, c.discipline, c.starts_at, c.duration_minutes, c.fee_cents, c.notes, s.name as studio_name, s.neighbourhood, s.timezone,
              exists (select 1 from public.cover_applications a where a.cover_id = c.id and a.instructor_id = $1) as applied
       from public.covers c join public.studios s on s.id = c.studio_id
       where c.status = 'open' and c.starts_at > now() order by c.starts_at`,
      [me],
    );
    const applications = await db.query<MyApplication>(
      `select a.id, a.status, c.title, c.starts_at, s.name as studio_name, s.timezone
       from public.cover_applications a join public.covers c on c.id = a.cover_id join public.studios s on s.id = c.studio_id
       where a.status in ('pending', 'declined', 'withdrawn') order by c.starts_at desc limit 10`,
    );
    const bookings = await db.query<MyBooking>(
      `select b.id, b.status, b.fee_cents, b.instructor_paid_cents, b.payout_hold_reason, c.title, c.starts_at, s.name as studio_name, s.timezone
       from public.bookings b join public.covers c on c.id = b.cover_id join public.studios s on s.id = b.studio_id
       order by c.starts_at desc`,
    );
    const earnings = await db.maybeOne<{ transferred_cents: number; reversed_cents: number; net_cents: number; transfer_count: number }>(
      "select transferred_cents, reversed_cents, net_cents, transfer_count from public.instructor_earnings",
    );
    const ledger = await db.query<LedgerRow>("select id, kind, amount_cents, external_ref, memo, created_at from public.ledger_entries order by created_at desc");
    return { profile, account, covers, applications, bookings, earnings, ledger };
  });
  const upcoming = data.bookings.filter((b) => ["awaiting_payment", "funds_held", "taught"].includes(b.status));
  const accountState = !data.account ? "Not started" : data.account.transfers_active ? "Active" : data.account.details_submitted ? "Needs information" : "In progress";

  return (
    <div>
      <PageHeader title={`Welcome, ${viewer.displayName}`} subtitle={data.profile.headline} actions={<Link href={`/instructors/${data.profile.slug}`} className="text-sm font-medium text-brand-700">View public profile</Link>} />
      <Notice notice={notice} error={error} />
      <div className="mb-6 grid gap-4 md:grid-cols-4">
        <Stat label="Net earnings" value={money(data.earnings?.net_cents ?? 0)} hint={countOf(data.earnings?.transfer_count ?? 0, "payout")} />
        <Stat label="Reversed" value={money(data.earnings?.reversed_cents ?? 0)} hint="Disputed payments" />
        <Stat label="Upcoming" value={upcoming.length} hint="Confirmed classes" />
        <Stat label="Payouts" value={accountState} hint="Stripe Connect Express" />
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card title="Open covers" subtitle="Apply with a short note. Studios confirm one applicant per class.">
            {data.covers.length === 0 ? <Empty>No open covers right now.</Empty> : (
              <ul className="divide-y divide-stone-100">
                {data.covers.map((c) => (
                  <li key={c.id} className="space-y-2 py-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="font-medium text-stone-900">{c.title} <span className="text-sm font-normal text-stone-500">at {c.studio_name}, {c.neighbourhood}</span></div>
                        <div className="text-xs text-stone-500">{c.discipline} · {when(c.starts_at, c.timezone)} · {c.duration_minutes} min · {money(c.fee_cents)} (you receive {money(payoutSplit(c.fee_cents).instructorCents)})</div>
                        {c.notes ? <div className="mt-1 text-xs text-stone-500">{c.notes}</div> : null}
                      </div>
                      {c.applied ? <Badge label="Applied" tone="green" /> : null}
                    </div>
                    {c.applied ? null : (
                      <form action={applyAction} className="flex gap-2">
                        <input type="hidden" name="coverId" value={c.id} />
                        <input name="message" placeholder="Short note to the studio" className={`${inputClass} flex-1`} defaultValue="Available and familiar with this format." />
                        <Button>Apply</Button>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="My classes">
            {data.bookings.length === 0 ? <Empty>No bookings yet.</Empty> : (
              <table className="w-full">
                <thead><tr><th className={th}>Class</th><th className={th}>Studio</th><th className={th}>Status</th><th className={th}>Paid to you</th></tr></thead>
                <tbody className="divide-y divide-stone-100">
                  {data.bookings.map((b) => (
                    <tr key={b.id}>
                      <td className={td}>{b.title}<div className="text-xs text-stone-500">{when(b.starts_at, b.timezone)}</div></td>
                      <td className={td}>{b.studio_name}</td>
                      <td className={td}><Badge status={b.status} />{b.payout_hold_reason ? <div className="mt-1 text-xs text-amber-700">{b.payout_hold_reason}</div> : null}</td>
                      <td className={td}>{b.instructor_paid_cents ? money(b.instructor_paid_cents) : "None yet"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
          <Card title="Payout history" subtitle="Transfers to your connected account, and any reversals.">
            {data.ledger.length === 0 ? <Empty>No payouts yet.</Empty> : (
              <table className="w-full">
                <thead><tr><th className={th}>Date</th><th className={th}>Description</th><th className={th}>Type</th><th className={th}>Amount</th></tr></thead>
                <tbody className="divide-y divide-stone-100">
                  {data.ledger.map((l) => (
                    <tr key={l.id}>
                      <td className={td}>{shortDate(l.created_at)}</td>
                      <td className={td}>{l.memo}<div className="font-mono text-xs text-stone-400">{l.external_ref}</div></td>
                      <td className={td}><Badge status={l.kind} label={l.kind === "transfer" ? "Payout" : "Reversal"} /></td>
                      <td className={`${td} font-medium ${l.kind === "transfer_reversal" ? "text-rose-700" : ""}`}>{l.kind === "transfer_reversal" ? "-" : ""}{money(l.amount_cents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </div>
        <div className="space-y-6">
          <Card title="Payout account" subtitle="Payouts go to your bank through Stripe Connect.">
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between"><dt className="text-stone-600">Status</dt><dd><Badge label={accountState} tone={data.account?.transfers_active ? "green" : "amber"} /></dd></div>
              <div className="flex justify-between"><dt className="text-stone-600">Details submitted</dt><dd>{data.account?.details_submitted ? "Yes" : "No"}</dd></div>
              <div className="flex justify-between"><dt className="text-stone-600">Transfers</dt><dd>{data.account?.transfers_active ? "Active" : "Not active"}</dd></div>
              {data.account?.requirements_due.length ? <div className="text-xs text-amber-700">Still needed: {data.account.requirements_due.join(", ")}</div> : null}
            </dl>
            {!data.account?.transfers_active ? (
              <form action={setupPayoutsAction} className="mt-4"><Button>{data.account ? "Continue payout setup" : "Set up payouts"}</Button></form>
            ) : null}
          </Card>
          <Card title="My applications">
            {data.applications.length === 0 ? <Empty>No pending applications.</Empty> : (
              <ul className="space-y-3">
                {data.applications.map((a) => (
                  <li key={a.id} className="text-sm">
                    <div className="flex items-center justify-between gap-2"><span className="font-medium">{a.title}</span><Badge status={a.status} /></div>
                    <div className="text-xs text-stone-500">{a.studio_name} · {when(a.starts_at, a.timezone)}</div>
                    {a.status === "pending" ? (
                      <form action={withdrawAction} className="mt-1"><input type="hidden" name="applicationId" value={a.id} /><Button variant="secondary">Withdraw</Button></form>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
