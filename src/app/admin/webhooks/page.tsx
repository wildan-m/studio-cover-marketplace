import { replayWebhookAction } from "@/app/actions/admin";
import { Badge, Button, Card, Notice, PageHeader, Stat, td, th } from "@/components/ui";
import { requireViewer } from "@/lib/auth/session";
import { asUser } from "@/lib/db/session";
import { appMode } from "@/lib/env";

interface LogRow { id: number; provider: string; event_id: string | null; event_type: string | null; outcome: string; detail: string; received_at: Date; has_payload: boolean }

const time = (value: Date) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" }).format(new Date(value));

export default async function WebhooksPage({ searchParams }: { searchParams: Promise<{ notice?: string; error?: string }> }) {
  const { notice, error } = await searchParams;
  const viewer = await requireViewer("admin");
  const data = await asUser(viewer.claims, async (db) => ({
    rows: await db.query<LogRow>("select id, provider, event_id, event_type, outcome, detail, received_at, payload is not null as has_payload from public.webhook_log order by received_at desc, id desc limit 200"),
    counts: await db.one<{ processed: number; duplicates: number; rejected: number }>(
      `select (select count(*) from public.processed_events)::int as processed,
              (select count(*) from public.webhook_log where outcome = 'duplicate')::int as duplicates,
              (select count(*) from public.webhook_log where outcome in ('rejected', 'failed'))::int as rejected`,
    ),
  }));
  const local = appMode() === "local";
  return (
    <div>
      <PageHeader title="Webhook log" subtitle="Stripe, application form and e-signature deliveries. Signatures are checked first; each event id is applied once." />
      <Notice notice={notice} error={error} />
      <div className="mb-6 grid gap-4 md:grid-cols-3">
        <Stat label="Events applied" value={data.counts.processed} hint="Rows in processed_events" />
        <Stat label="Duplicates skipped" value={data.counts.duplicates} />
        <Stat label="Rejected or failed" value={data.counts.rejected} />
      </div>
      <Card>
        <table className="w-full">
          <thead><tr><th className={th}>Received</th><th className={th}>Source</th><th className={th}>Event</th><th className={th}>Outcome</th><th className={th}>Detail</th><th className={th}></th></tr></thead>
          <tbody className="divide-y divide-stone-100">
            {data.rows.map((r) => (
              <tr key={r.id}>
                <td className={`${td} whitespace-nowrap`}>{time(r.received_at)}</td>
                <td className={td}>{r.provider}</td>
                <td className={td}>{r.event_type ?? "Unknown"}<div className="font-mono text-xs text-stone-400">{r.event_id ?? ""}</div></td>
                <td className={td}><Badge status={r.outcome === "rejected" ? "rejected_signature" : r.outcome} label={r.outcome.charAt(0).toUpperCase() + r.outcome.slice(1)} /></td>
                <td className={`${td} max-w-md text-xs text-stone-600`}>{r.detail}</td>
                <td className={td}>
                  {local && r.provider === "stripe" && r.has_payload && r.outcome === "processed" ? (
                    <form action={replayWebhookAction}><input type="hidden" name="logId" value={r.id} /><Button variant="secondary">Redeliver</Button></form>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
