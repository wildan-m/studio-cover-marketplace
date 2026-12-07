import { approveAction, rejectAction, sendAgreementAction } from "@/app/actions/admin";
import { Badge, Button, Card, Notice, PageHeader, inputClass, td, th } from "@/components/ui";
import { requireViewer } from "@/lib/auth/session";
import { asUser } from "@/lib/db/session";
import { countOf, shortDate } from "@/lib/format";

interface Application {
  id: string; full_name: string; email: string; city: string; disciplines: string[]; certifications: string[]; years_teaching: number;
  status: string; review_note: string | null; received_at: Date; envelope_id: string | null; envelope_status: string | null; provider: string | null;
}

export default async function ApplicationsPage({ searchParams }: { searchParams: Promise<{ notice?: string; error?: string }> }) {
  const { notice, error } = await searchParams;
  const viewer = await requireViewer("admin");
  const applications = await asUser(viewer.claims, (db) =>
    db.query<Application>(
      `select a.id, a.full_name, a.email, a.city, a.disciplines, a.certifications, a.years_teaching, a.status, a.review_note, a.received_at,
              e.envelope_id, e.status as envelope_status, e.provider
       from public.instructor_applications a
       left join lateral (select * from public.agreement_envelopes e where e.application_id = a.id order by e.sent_at desc limit 1) e on true
       order by case a.status when 'agreement_signed' then 0 when 'received' then 1 when 'agreement_sent' then 2 else 3 end, a.received_at desc`,
    ),
  );
  return (
    <div>
      <PageHeader title="Instructor applications" subtitle="Received through the application form webhook. Approve after certifications are checked and the contractor agreement is signed." />
      <Notice notice={notice} error={error} />
      <Card>
        <table className="w-full">
          <thead><tr><th className={th}>Applicant</th><th className={th}>Teaches</th><th className={th}>Certifications</th><th className={th}>Agreement</th><th className={th}>Status</th><th className={th}>Next step</th></tr></thead>
          <tbody className="divide-y divide-stone-100">
            {applications.map((a) => (
              <tr key={a.id}>
                <td className={td}><div className="font-medium">{a.full_name}</div><div className="text-xs text-stone-500">{a.email} · {a.city}</div><div className="text-xs text-stone-400">Received {shortDate(a.received_at)}</div></td>
                <td className={td}>{a.disciplines.join(", ")}<div className="text-xs text-stone-500">{countOf(a.years_teaching, "yr")}</div></td>
                <td className={`${td} text-xs`}>{a.certifications.join(", ")}</td>
                <td className={td}>
                  {a.envelope_status ? <Badge status={a.envelope_status} /> : <span className="text-xs text-stone-400">Not sent</span>}
                  {a.envelope_status === "sent" && a.provider === "local" ? <a href={`/local-esign/${a.envelope_id}`} className="mt-1 block text-xs text-brand-700 underline">Open signing page</a> : null}
                </td>
                <td className={td}><Badge status={a.status} />{a.review_note ? <div className="mt-1 text-xs text-stone-500">{a.review_note}</div> : null}</td>
                <td className={td}>
                  <div className="flex flex-col gap-2">
                    {a.status === "received" ? <form action={sendAgreementAction}><input type="hidden" name="applicationId" value={a.id} /><Button>Send agreement</Button></form> : null}
                    {a.status === "agreement_signed" ? <form action={approveAction}><input type="hidden" name="applicationId" value={a.id} /><Button>Approve</Button></form> : null}
                    {["received", "agreement_sent", "agreement_signed"].includes(a.status) ? (
                      <form action={rejectAction} className="flex gap-1">
                        <input type="hidden" name="applicationId" value={a.id} />
                        <input name="note" placeholder="Reason" className={`${inputClass} w-28`} />
                        <Button variant="danger">Reject</Button>
                      </form>
                    ) : null}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
