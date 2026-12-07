import { notFound } from "next/navigation";
import { signAgreementAction } from "@/app/actions/local";
import { Badge, Button, Card, Notice, PageHeader, SimulatorBanner } from "@/components/ui";
import { asService } from "@/lib/db/session";

export default async function LocalSigning({ params, searchParams }: { params: Promise<{ envelopeId: string }>; searchParams: Promise<{ notice?: string; error?: string }> }) {
  const [{ envelopeId }, { notice, error }] = await Promise.all([params, searchParams]);
  const envelope = await asService((db) =>
    db.maybeOne<{ status: string; full_name: string }>(
      "select e.status, a.full_name from public.agreement_envelopes e join public.instructor_applications a on a.id = e.application_id where e.envelope_id = $1",
      [envelopeId],
    ),
  );
  if (!envelope) notFound();
  return (
    <div className="mx-auto max-w-2xl">
      <SimulatorBanner>Stands in for the e-signature provider. Signing posts a signed envelope-completed event to the e-signature webhook.</SimulatorBanner>
      <PageHeader title="Independent contractor agreement" subtitle={`Prepared for ${envelope.full_name}`} actions={<Badge status={envelope.status} />} />
      <Notice notice={notice} error={error} />
      <Card>
        <div className="space-y-3 text-sm leading-6 text-stone-700">
          <p>1. You teach cover classes as an independent contractor, not as an employee of the platform or any studio.</p>
          <p>2. Studios pay the class fee through the platform. You receive the fee less a 15% platform fee after the class is taught, by transfer to your connected payout account.</p>
          <p>3. If a studio cancels less than 24 hours before a class, you receive half of the class fee less the platform fee.</p>
          <p>4. If a studio&apos;s payment is disputed after your payout, the payout may be reversed while the dispute is reviewed.</p>
          <p>5. You keep your certifications current and tell us if any lapse.</p>
        </div>
        {envelope.status === "sent" ? (
          <form action={signAgreementAction} className="mt-5">
            <input type="hidden" name="envelopeId" value={envelopeId} />
            <Button>Sign agreement</Button>
          </form>
        ) : <p className="mt-5 text-sm text-emerald-700">This agreement is {envelope.status}.</p>}
      </Card>
    </div>
  );
}
