import { retryPayoutAction, simulateDisputeAction } from "@/app/actions/admin";
import { Badge, Button, Card, Empty, Notice, PageHeader, Stat, td, th } from "@/components/ui";
import { requireViewer } from "@/lib/auth/session";
import { asUser } from "@/lib/db/session";
import { appMode } from "@/lib/env";
import { money, shortDate } from "@/lib/format";

interface Entry { id: number; kind: string; amount_cents: number; external_ref: string; memo: string; created_at: Date; studio_name: string; instructor_name: string | null; transfer_group: string }
interface Booking { id: string; status: string; title: string; fee_cents: number; instructor_paid_cents: number; payout_hold_reason: string | null; instructor_name: string; studio_name: string; transfer_group: string }

export default async function LedgerPage({ searchParams }: { searchParams: Promise<{ notice?: string; error?: string }> }) {
  const { notice, error } = await searchParams;
  const viewer = await requireViewer("admin");
  const data = await asUser(viewer.claims, async (db) => ({
    entries: await db.query<Entry>(
      `select l.id, l.kind, l.amount_cents, l.external_ref, l.memo, l.created_at, s.name as studio_name, i.display_name as instructor_name, b.transfer_group
       from public.ledger_entries l join public.studios s on s.id = l.studio_id join public.bookings b on b.id = l.booking_id
       left join public.instructors i on i.id = l.instructor_id order by l.created_at desc, l.id desc limit 200`,
    ),
    totals: await db.query<{ kind: string; total: number }>("select kind, sum(amount_cents)::int as total from public.ledger_entries group by kind"),
    bookings: await db.query<Booking>(
      `select b.id, b.status, c.title, b.fee_cents, b.instructor_paid_cents, b.payout_hold_reason, i.display_name as instructor_name, s.name as studio_name, b.transfer_group
       from public.bookings b join public.covers c on c.id = b.cover_id join public.instructors i on i.id = b.instructor_id join public.studios s on s.id = b.studio_id
       where b.payout_hold_reason is not null or b.status = 'paid_out' order by c.starts_at desc`,
    ),
  }));
  const total = (kind: string) => data.totals.find((t) => t.kind === kind)?.total ?? 0;
  const held = data.bookings.filter((b) => b.payout_hold_reason && b.status !== "reversed");
  const paidOut = data.bookings.filter((b) => b.status === "paid_out");
  const local = appMode() === "local";
  return (
    <div>
      <PageHeader title="Ledger" subtitle="Every money movement, keyed by the Stripe object that moved it. Entries are written once, whether the API response or the webhook arrives first." />
      <Notice notice={notice} error={error} />
      <div className="mb-6 grid gap-4 md:grid-cols-5">
        <Stat label="Charges" value={money(total("charge"))} />
        <Stat label="Refunds" value={money(total("refund"))} />
        <Stat label="Transfers" value={money(total("transfer"))} />
        <Stat label="Reversals" value={money(total("transfer_reversal"))} />
        <Stat label="Platform fees" value={money(total("platform_fee"))} />
      </div>
      <div className="mb-6 grid gap-6 lg:grid-cols-2">
        <Card title="Payouts on hold">
          {held.length === 0 ? <Empty>No held payouts.</Empty> : (
            <ul className="divide-y divide-stone-100">
              {held.map((b) => (
                <li key={b.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <div><div className="font-medium">{b.title} · {b.instructor_name}</div><div className="text-xs text-amber-700">{b.payout_hold_reason}</div></div>
                  {b.status === "taught" ? <form action={retryPayoutAction}><input type="hidden" name="bookingId" value={b.id} /><Button variant="secondary">Retry payout</Button></form> : <Badge status={b.status} />}
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Paid-out bookings" subtitle={local ? "Local mode: have the payment simulator report a dispute to see the transfer reversed." : "Disputes arrive from Stripe and reverse the transfer automatically."}>
          {paidOut.length === 0 ? <Empty>No paid-out bookings.</Empty> : (
            <ul className="divide-y divide-stone-100">
              {paidOut.map((b) => (
                <li key={b.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <div><div className="font-medium">{b.title} · {b.studio_name}</div><div className="text-xs text-stone-500">{b.instructor_name} received {money(b.instructor_paid_cents)}</div></div>
                  {local ? <form action={simulateDisputeAction}><input type="hidden" name="bookingId" value={b.id} /><Button variant="danger">Simulate dispute</Button></form> : null}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <Card title="Entries">
        <table className="w-full">
          <thead><tr><th className={th}>Date</th><th className={th}>Type</th><th className={th}>Amount</th><th className={th}>Studio</th><th className={th}>Instructor</th><th className={th}>Memo and reference</th></tr></thead>
          <tbody className="divide-y divide-stone-100">
            {data.entries.map((e) => (
              <tr key={e.id}>
                <td className={td}>{shortDate(e.created_at)}</td>
                <td className={td}><Badge status={e.kind} /></td>
                <td className={`${td} font-medium ${e.kind === "refund" || e.kind === "transfer_reversal" ? "text-rose-700" : ""}`}>{money(e.amount_cents)}</td>
                <td className={`${td} whitespace-nowrap`}>{e.studio_name}</td>
                <td className={`${td} whitespace-nowrap`}>{e.instructor_name ?? ""}</td>
                <td className={td}>{e.memo}<div className="font-mono text-xs text-stone-400">{e.external_ref} · {e.transfer_group.slice(0, 20)}…</div></td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
