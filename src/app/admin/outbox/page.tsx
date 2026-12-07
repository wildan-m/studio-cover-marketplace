import { Badge, Card, PageHeader, td, th } from "@/components/ui";
import { requireViewer } from "@/lib/auth/session";
import { asUser } from "@/lib/db/session";
import { appMode } from "@/lib/env";

interface Email { id: string; to_address: string; subject: string; template: string; body_text: string; status: string; created_at: Date; provider_message_id: string | null }

export default async function OutboxPage() {
  const viewer = await requireViewer("admin");
  const emails = await asUser(viewer.claims, (db) =>
    db.query<Email>("select id, to_address, subject, template, body_text, status, created_at, provider_message_id from public.email_outbox order by created_at desc limit 200"),
  );
  return (
    <div>
      <PageHeader
        title="Email outbox"
        subtitle={appMode() === "local" ? "Local mode: emails are captured here instead of being sent." : "Sent through Resend; each send uses the outbox row as its idempotency key."}
      />
      <Card>
        <table className="w-full">
          <thead><tr><th className={th}>Created</th><th className={th}>To</th><th className={th}>Message</th><th className={th}>Status</th></tr></thead>
          <tbody className="divide-y divide-stone-100">
            {emails.map((e) => (
              <tr key={e.id}>
                <td className={`${td} whitespace-nowrap`}>{new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" }).format(new Date(e.created_at))}</td>
                <td className={td}>{e.to_address}</td>
                <td className={td}><div className="font-medium">{e.subject}</div><div className="text-xs text-stone-600">{e.body_text}</div><div className="font-mono text-xs text-stone-400">{e.template}</div></td>
                <td className={td}><Badge status={e.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
