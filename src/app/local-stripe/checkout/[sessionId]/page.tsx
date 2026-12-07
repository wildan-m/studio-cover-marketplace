import { notFound } from "next/navigation";
import { completeCheckoutAction } from "@/app/actions/local";
import { Button, Card, Notice, PageHeader, SimulatorBanner } from "@/components/ui";
import { money } from "@/lib/format";
import { localSimulator } from "@/lib/payments";

export default async function LocalCheckout({ params, searchParams }: { params: Promise<{ sessionId: string }>; searchParams: Promise<{ notice?: string; error?: string }> }) {
  const [{ sessionId }, { notice, error }] = await Promise.all([params, searchParams]);
  const session = await localSimulator().getCheckout(sessionId);
  if (!session) notFound();
  const paid = session.status === "complete";
  return (
    <div className="mx-auto max-w-lg">
      <SimulatorBanner>No card is charged. In hosted mode this step is Stripe Checkout; here the simulator sends the same signed events to the same webhook handler.</SimulatorBanner>
      <PageHeader title="Pay for cover class" subtitle={String(session.description)} />
      <Notice notice={notice} error={error} />
      <Card>
        <dl className="space-y-2 text-sm">
          <div className="flex justify-between"><dt className="text-stone-600">Amount</dt><dd className="text-lg font-semibold">{money(Number(session.amount_total))}</dd></div>
          <div className="flex justify-between"><dt className="text-stone-600">Billing email</dt><dd>{String(session.customer_email)}</dd></div>
          <div className="flex justify-between"><dt className="text-stone-600">Transfer group</dt><dd className="font-mono text-xs">{String(session.transfer_group)}</dd></div>
          <div className="flex justify-between"><dt className="text-stone-600">Session</dt><dd className="font-mono text-xs">{sessionId}</dd></div>
        </dl>
        {paid ? <p className="mt-4 text-sm text-emerald-700">This session is already paid.</p> : (
          <form action={completeCheckoutAction} className="mt-5 flex gap-2">
            <input type="hidden" name="sessionId" value={sessionId} />
            <Button name="outcome" value="succeeded">Pay {money(Number(session.amount_total))}</Button>
            <Button name="outcome" value="failed" variant="secondary">Decline card</Button>
          </form>
        )}
      </Card>
    </div>
  );
}
