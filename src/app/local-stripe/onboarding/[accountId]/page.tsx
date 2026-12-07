import { completeOnboardingAction } from "@/app/actions/local";
import { Button, Card, Notice, PageHeader, SimulatorBanner } from "@/components/ui";

export default async function LocalOnboarding({ params, searchParams }: { params: Promise<{ accountId: string }>; searchParams: Promise<{ return?: string; notice?: string; error?: string }> }) {
  const [{ accountId }, query] = await Promise.all([params, searchParams]);
  return (
    <div className="mx-auto max-w-lg">
      <SimulatorBanner>In hosted mode this is Stripe&apos;s Express onboarding. Finishing here sends an account.updated event through the webhook handler.</SimulatorBanner>
      <PageHeader title="Payout setup" subtitle={`Connected account ${accountId}`} />
      <Notice notice={query.notice} error={query.error} />
      <Card>
        <p className="text-sm text-stone-600">Identity, tax details and a bank account are collected here. Choose how this onboarding session ends.</p>
        <form action={completeOnboardingAction} className="mt-5 flex gap-2">
          <input type="hidden" name="accountId" value={accountId} />
          <input type="hidden" name="returnTo" value={query.return ?? "/instructor"} />
          <Button name="outcome" value="complete">Finish setup</Button>
          <Button name="outcome" value="incomplete" variant="secondary">Leave bank account for later</Button>
        </form>
      </Card>
    </div>
  );
}
