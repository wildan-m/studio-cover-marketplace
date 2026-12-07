import { assignAction } from "@/app/actions/admin";
import { Badge, Button, Card, Empty, Notice, PageHeader, inputClass, td, th } from "@/components/ui";
import { requireViewer } from "@/lib/auth/session";
import { asUser } from "@/lib/db/session";
import { money, when } from "@/lib/format";

interface Row { cover_id: string; title: string; discipline: string; starts_at: Date; fee_cents: number; status: string; studio_name: string; timezone: string; applicants: number; booking_status: string | null; instructor_id: string | null; instructor_name: string | null }
interface Instructor { id: string; display_name: string; disciplines: string[] }

export default async function MatchesPage({ searchParams }: { searchParams: Promise<{ notice?: string; error?: string }> }) {
  const { notice, error } = await searchParams;
  const viewer = await requireViewer("admin");
  const { rows, instructors } = await asUser(viewer.claims, async (db) => ({
    rows: await db.query<Row>(
      `select c.id as cover_id, c.title, c.discipline, c.starts_at, c.fee_cents, c.status, s.name as studio_name, s.timezone,
              (select count(*) from public.cover_applications a where a.cover_id = c.id and a.status = 'pending')::int as applicants,
              b.status as booking_status, b.instructor_id, i.display_name as instructor_name
       from public.covers c join public.studios s on s.id = c.studio_id
       left join public.bookings b on b.cover_id = c.id left join public.instructors i on i.id = b.instructor_id
       where c.starts_at > now() and (c.status = 'open' or b.status in ('awaiting_payment', 'funds_held'))
       order by c.starts_at`,
    ),
    instructors: await db.query<Instructor>("select id, display_name, disciplines from public.instructors where status = 'approved' order by display_name"),
  }));
  return (
    <div>
      <PageHeader title="Matches" subtitle="Match open covers directly, or change the instructor on a booking before it is paid out." />
      <Notice notice={notice} error={error} />
      <Card>
        {rows.length === 0 ? <Empty>Nothing needs matching.</Empty> : (
          <table className="w-full">
            <thead><tr><th className={th}>Cover</th><th className={th}>Studio</th><th className={th}>Current</th><th className={th}>Assign instructor</th></tr></thead>
            <tbody className="divide-y divide-stone-100">
              {rows.map((r) => (
                <tr key={r.cover_id}>
                  <td className={td}><div className="font-medium">{r.title}</div><div className="text-xs text-stone-500">{r.discipline} · {when(r.starts_at, r.timezone)} · {money(r.fee_cents)}</div></td>
                  <td className={td}>{r.studio_name}</td>
                  <td className={td}>
                    {r.booking_status ? <><div>{r.instructor_name}</div><Badge status={r.booking_status} /></> : <><Badge status="open" /><div className="mt-1 text-xs text-stone-500">{r.applicants} applicant{r.applicants === 1 ? "" : "s"}</div></>}
                  </td>
                  <td className={td}>
                    <form action={assignAction} className="flex gap-2">
                      <input type="hidden" name="coverId" value={r.cover_id} />
                      <select name="instructorId" className={`${inputClass} w-56`} defaultValue={instructors.find((i) => i.disciplines.includes(r.discipline) && i.id !== r.instructor_id)?.id}>
                        {instructors.filter((i) => i.id !== r.instructor_id).map((i) => (
                          <option key={i.id} value={i.id}>{i.display_name}{i.disciplines.includes(r.discipline) ? "" : " (other format)"}</option>
                        ))}
                      </select>
                      <Button variant={r.booking_status ? "secondary" : "primary"}>{r.booking_status ? "Reassign" : "Match"}</Button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
