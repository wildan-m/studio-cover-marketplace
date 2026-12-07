import Link from "next/link";
import { notFound } from "next/navigation";
import { confirmApplicantAction } from "@/app/actions/studio";
import { Badge, Button, Card, Empty, Notice, PageHeader, td, th } from "@/components/ui";
import { requireViewer } from "@/lib/auth/session";
import { asUser } from "@/lib/db/session";
import { countOf, money, when } from "@/lib/format";
import { payoutSplit } from "@/lib/pricing";

interface Cover { id: string; title: string; discipline: string; starts_at: Date; duration_minutes: number; fee_cents: number; notes: string; status: string; studio_name: string; timezone: string }
interface Applicant { id: string; status: string; message: string; created_at: Date; display_name: string; slug: string; headline: string; years_teaching: number; certifications: string[] }

export default async function CoverPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ notice?: string; error?: string }> }) {
  const [{ id }, { notice, error }] = await Promise.all([params, searchParams]);
  const viewer = await requireViewer("studio", "admin");
  const data = await asUser(viewer.claims, async (db) => {
    const cover = await db.maybeOne<Cover>(
      `select c.id, c.title, c.discipline, c.starts_at, c.duration_minutes, c.fee_cents, c.notes, c.status, s.name as studio_name, s.timezone
       from public.covers c join public.studios s on s.id = c.studio_id where c.id = $1`,
      [id],
    );
    if (!cover) return null;
    const applicants = await db.query<Applicant>(
      `select a.id, a.status, a.message, a.created_at, i.display_name, i.slug, i.headline, i.years_teaching, i.certifications
       from public.cover_applications a join public.instructors i on i.id = a.instructor_id
       where a.cover_id = $1 order by a.status = 'pending' desc, a.created_at`,
      [id],
    );
    const booking = await db.maybeOne<{ id: string; status: string; instructor_name: string }>(
      "select b.id, b.status, i.display_name as instructor_name from public.bookings b join public.instructors i on i.id = b.instructor_id where b.cover_id = $1",
      [id],
    );
    return { cover, applicants, booking };
  });
  if (!data) notFound();
  const { cover, applicants, booking } = data;
  const split = payoutSplit(cover.fee_cents);
  return (
    <div>
      <PageHeader title={cover.title} subtitle={`${cover.studio_name} · ${cover.discipline} · ${when(cover.starts_at, cover.timezone)} · ${cover.duration_minutes} min`} actions={<Badge status={cover.status} />} />
      <Notice notice={notice} error={error} />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Applicants" subtitle="Confirming an applicant takes you to payment. Funds are held until the class is taught." className="lg:col-span-2">
          {applicants.length === 0 ? <Empty>No applicants yet. Approved instructors are notified of new covers.</Empty> : (
            <table className="w-full">
              <thead><tr><th className={th}>Instructor</th><th className={th}>Message</th><th className={th}>Status</th><th className={th}></th></tr></thead>
              <tbody className="divide-y divide-stone-100">
                {applicants.map((a) => (
                  <tr key={a.id}>
                    <td className={td}>
                      <Link href={`/instructors/${a.slug}`} className="font-medium hover:underline">{a.display_name}</Link>
                      <div className="text-xs text-stone-500">{a.headline} · {countOf(a.years_teaching, "yr")}</div>
                      <div className="text-xs text-stone-500">{a.certifications.join(", ")}</div>
                    </td>
                    <td className={`${td} max-w-xs text-stone-600`}>{a.message}</td>
                    <td className={td}><Badge status={a.status} /></td>
                    <td className={td}>
                      {a.status === "pending" && cover.status === "open" ? (
                        <form action={confirmApplicantAction}>
                          <input type="hidden" name="applicationId" value={a.id} />
                          <input type="hidden" name="coverId" value={cover.id} />
                          <Button>Confirm and pay {money(cover.fee_cents)}</Button>
                        </form>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
        <div className="space-y-6">
          <Card title="Payment breakdown">
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between"><dt className="text-stone-600">Class fee</dt><dd className="font-medium">{money(cover.fee_cents)}</dd></div>
              <div className="flex justify-between"><dt className="text-stone-600">Instructor receives</dt><dd>{money(split.instructorCents)}</dd></div>
              <div className="flex justify-between"><dt className="text-stone-600">Platform fee (15%)</dt><dd>{money(split.platformFeeCents)}</dd></div>
            </dl>
            {cover.notes ? <p className="mt-4 rounded-lg bg-stone-50 p-3 text-sm text-stone-600">{cover.notes}</p> : null}
          </Card>
          {booking ? (
            <Card title="Booking">
              <p className="text-sm text-stone-700">{booking.instructor_name}</p>
              <div className="mt-2"><Badge status={booking.status} /></div>
              <Link href="/studio" className="mt-3 inline-block text-sm font-medium text-brand-700">Manage in dashboard</Link>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}
