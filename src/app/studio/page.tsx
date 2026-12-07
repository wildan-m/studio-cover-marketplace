import Link from "next/link";
import { cancelBookingAction, markTaughtAction, payNowAction, postCoverAction } from "@/app/actions/studio";
import { Badge, Button, Card, Empty, Notice, PageHeader, Stat, inputClass, td, th } from "@/components/ui";
import { requireViewer } from "@/lib/auth/session";
import { DISCIPLINES } from "@/lib/bookings/service";
import { asUser } from "@/lib/db/session";
import { countOf, money, when } from "@/lib/format";
import { cancellationQuote } from "@/lib/pricing";

interface Studio { id: string; name: string; neighbourhood: string; timezone: string }
interface OpenCover { id: string; title: string; discipline: string; starts_at: Date; fee_cents: number; applicants: number; studio_name: string }
interface BookingRow {
  id: string; status: string; fee_cents: number; refunded_cents: number; payout_hold_reason: string | null; matched_by: string;
  title: string; starts_at: Date; timezone: string; instructor_name: string; instructor_slug: string; studio_name: string; cover_id: string;
}

export default async function StudioDashboard({ searchParams }: { searchParams: Promise<{ notice?: string; error?: string }> }) {
  const { notice, error } = await searchParams;
  const viewer = await requireViewer("studio");
  const data = await asUser(viewer.claims, async (db) => {
    const studios = await db.query<Studio>(
      "select s.id, s.name, s.neighbourhood, s.timezone from public.studios s where s.id in (select studio_id from public.studio_members where user_id = auth.uid()) order by s.name",
    );
    const covers = await db.query<OpenCover>(
      `select c.id, c.title, c.discipline, c.starts_at, c.fee_cents, s.name as studio_name,
              (select count(*) from public.cover_applications a where a.cover_id = c.id and a.status = 'pending')::int as applicants
       from public.covers c join public.studios s on s.id = c.studio_id
       where c.status = 'open' and c.studio_id = any($1) order by c.starts_at`,
      [viewer.studioIds],
    );
    // RLS limits bookings to this manager's studios even without the filter; the filter keeps admins scoped too.
    const bookings = await db.query<BookingRow>(
      `select b.id, b.status, b.fee_cents, b.refunded_cents, b.payout_hold_reason, b.matched_by, b.cover_id,
              c.title, c.starts_at, s.timezone, s.name as studio_name, i.display_name as instructor_name, i.slug as instructor_slug
       from public.bookings b join public.covers c on c.id = b.cover_id join public.studios s on s.id = b.studio_id
       join public.instructors i on i.id = b.instructor_id
       where b.studio_id = any($1) order by c.starts_at desc`,
      [viewer.studioIds],
    );
    const spend = await db.one<{ charged: number; refunded: number }>(
      `select coalesce(sum(amount_cents) filter (where kind = 'charge'), 0)::int as charged,
              coalesce(sum(amount_cents) filter (where kind = 'refund'), 0)::int as refunded
       from public.ledger_entries where studio_id = any($1)`,
      [viewer.studioIds],
    );
    return { studios, covers, bookings, spend };
  });
  const active = data.bookings.filter((b) => ["awaiting_payment", "funds_held", "taught"].includes(b.status));
  const history = data.bookings.filter((b) => !["awaiting_payment", "funds_held", "taught"].includes(b.status));
  const studio = data.studios[0];
  const now = new Date();
  const defaultStart = new Date(now.getTime() + 3 * 86_400_000).toISOString().slice(0, 11) + "18:00";

  return (
    <div>
      <PageHeader title={studio ? studio.name : "Studio"} subtitle={studio ? `${studio.neighbourhood} · covers, bookings and payments` : undefined} />
      <Notice notice={notice} error={error} />
      <div className="mb-6 grid gap-4 md:grid-cols-4">
        <Stat label="Open covers" value={data.covers.length} hint={`${countOf(data.covers.reduce((n, c) => n + c.applicants, 0), "applicant")} waiting`} />
        <Stat label="Awaiting payment" value={active.filter((b) => b.status === "awaiting_payment").length} />
        <Stat label="Funds held" value={money(active.filter((b) => b.status === "funds_held").reduce((n, b) => n + b.fee_cents, 0))} hint="Released when classes are taught" />
        <Stat label="Net spend" value={money(data.spend.charged - data.spend.refunded)} hint={`${money(data.spend.refunded)} refunded`} />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card title="Upcoming and unpaid bookings" subtitle="Pay to lock a booking. Mark it taught after the class to release the instructor's payout.">
            {active.length === 0 ? <Empty>No active bookings.</Empty> : (
              <table className="w-full">
                <thead><tr><th className={th}>Class</th><th className={th}>Instructor</th><th className={th}>Status</th><th className={th}>Actions</th></tr></thead>
                <tbody className="divide-y divide-stone-100">
                  {active.map((b) => {
                    const started = new Date(b.starts_at) <= now;
                    const quote = cancellationQuote(b.fee_cents, new Date(b.starts_at), now);
                    return (
                      <tr key={b.id}>
                        <td className={td}><Link href={`/studio/covers/${b.cover_id}`} className="font-medium hover:underline">{b.title}</Link><div className="text-xs text-stone-500">{when(b.starts_at, b.timezone)} · {money(b.fee_cents)}</div></td>
                        <td className={td}><Link href={`/instructors/${b.instructor_slug}`} className="hover:underline">{b.instructor_name}</Link>{b.matched_by === "admin" ? <div className="text-xs text-stone-500">Matched by our team</div> : null}</td>
                        <td className={td}><Badge status={b.status} />{b.payout_hold_reason ? <div className="mt-1 text-xs text-amber-700">{b.payout_hold_reason}</div> : null}</td>
                        <td className={td}>
                          <div className="flex flex-wrap gap-2">
                            {b.status === "awaiting_payment" ? (
                              <form action={payNowAction}><input type="hidden" name="bookingId" value={b.id} /><Button>Pay {money(b.fee_cents)}</Button></form>
                            ) : null}
                            {b.status === "funds_held" && started ? (
                              <form action={markTaughtAction}><input type="hidden" name="bookingId" value={b.id} /><Button>Mark taught</Button></form>
                            ) : null}
                            {(b.status === "funds_held" && !started) || b.status === "awaiting_payment" ? (
                              <form action={cancelBookingAction}>
                                <input type="hidden" name="bookingId" value={b.id} />
                                <Button variant="danger">{b.status === "awaiting_payment" ? "Cancel" : quote.kind === "full_refund" ? `Cancel, refund ${money(quote.refundCents)}` : `Late cancel, refund ${money(quote.refundCents)}`}</Button>
                              </form>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </Card>

          <Card title="Open covers" subtitle="Covers still looking for an instructor.">
            {data.covers.length === 0 ? <Empty>No open covers. Post one on the right.</Empty> : (
              <ul className="divide-y divide-stone-100">
                {data.covers.map((c) => (
                  <li key={c.id} className="flex items-center justify-between py-3">
                    <div>
                      <Link href={`/studio/covers/${c.id}`} className="font-medium text-stone-900 hover:underline">{c.title}</Link>
                      <div className="text-xs text-stone-500">{c.discipline} · {when(c.starts_at, studio?.timezone)} · {money(c.fee_cents)}</div>
                    </div>
                    <Link href={`/studio/covers/${c.id}`} className="text-sm font-medium text-brand-700">{c.applicants} applicant{c.applicants === 1 ? "" : "s"}</Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="History">
            {history.length === 0 ? <Empty>No past bookings yet.</Empty> : (
              <table className="w-full">
                <thead><tr><th className={th}>Class</th><th className={th}>Instructor</th><th className={th}>Paid</th><th className={th}>Refunded</th><th className={th}>Status</th></tr></thead>
                <tbody className="divide-y divide-stone-100">
                  {history.map((b) => (
                    <tr key={b.id}>
                      <td className={td}>{b.title}<div className="text-xs text-stone-500">{when(b.starts_at, b.timezone)}</div></td>
                      <td className={td}>{b.instructor_name}</td>
                      <td className={td}>{b.status === "cancelled" ? "None" : money(b.fee_cents)}</td>
                      <td className={td}>{b.refunded_cents ? money(b.refunded_cents) : "None"}</td>
                      <td className={td}><Badge status={b.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </div>

        <Card title="Post a cover" subtitle="Approved instructors who teach this format can apply.">
          <form action={postCoverAction} className="space-y-3">
            <input type="hidden" name="studioId" value={studio?.id ?? ""} />
            <label className="block text-sm">Class title<input name="title" required className={inputClass} defaultValue="Evening Reformer Flow" /></label>
            <label className="block text-sm">Format
              <select name="discipline" className={inputClass} defaultValue={DISCIPLINES[0]}>
                {DISCIPLINES.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </label>
            <label className="block text-sm">Starts (studio time)<input name="startsAt" type="datetime-local" required className={inputClass} defaultValue={defaultStart} /></label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-sm">Minutes<input name="durationMinutes" type="number" min={15} max={240} defaultValue={50} className={inputClass} /></label>
              <label className="block text-sm">Fee (USD)<input name="feeDollars" type="number" min={10} max={1000} step="0.01" defaultValue={85} className={inputClass} /></label>
            </div>
            <label className="block text-sm">Notes for the instructor<textarea name="notes" rows={3} className={inputClass} defaultValue="Front desk opens 30 minutes before class." /></label>
            <Button>Post cover</Button>
            <p className="text-xs text-stone-500">Cancel 24 hours or more before the class for a full refund. Later cancellations pay the instructor half the fee.</p>
          </form>
        </Card>
      </div>
    </div>
  );
}
