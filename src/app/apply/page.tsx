import { submitApplicationAction } from "@/app/actions/local";
import { Button, Card, Notice, PageHeader, inputClass } from "@/components/ui";
import { DISCIPLINES } from "@/lib/bookings/service";
import { appMode } from "@/lib/env";

export default async function ApplyPage({ searchParams }: { searchParams: Promise<{ notice?: string; error?: string }> }) {
  const { notice, error } = await searchParams;
  if (appMode() === "hosted") {
    return (
      <div className="mx-auto max-w-xl">
        <PageHeader title="Teach covers with us" subtitle="Applications are reviewed within two business days." />
        <Card>
          <a href={process.env.NEXT_PUBLIC_APPLICATION_FORM_URL ?? "#"} className="font-medium text-brand-700 underline">Open the application form</a>
        </Card>
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Teach covers with us" subtitle="Local mode: this form stands in for the hosted application form and posts a signed submission to the same intake webhook." />
      <Notice notice={notice} error={error} />
      <Card>
        <form action={submitApplicationAction} className="grid gap-4 md:grid-cols-2">
          <label className="text-sm">Full name<input name="fullName" required className={inputClass} defaultValue="Test Applicant 5" /></label>
          <label className="text-sm">Email<input name="email" type="email" required className={inputClass} defaultValue="applicant5@classcover.test" /></label>
          <label className="text-sm">City<input name="city" required className={inputClass} defaultValue="Portland, OR" /></label>
          <label className="text-sm">Years teaching<input name="yearsTeaching" type="number" min={0} className={inputClass} defaultValue={5} /></label>
          <fieldset className="md:col-span-2">
            <legend className="text-sm">Disciplines</legend>
            <div className="mt-1 flex flex-wrap gap-3">
              {DISCIPLINES.map((d) => (
                <label key={d} className="flex items-center gap-1 text-sm"><input type="checkbox" name="disciplines" value={d} defaultChecked={d === "Barre"} /> {d}</label>
              ))}
            </div>
          </fieldset>
          <label className="text-sm md:col-span-2">Certifications (comma separated)<input name="certifications" className={inputClass} defaultValue="Barre instructor certification, CPR and AED" /></label>
          <label className="text-sm md:col-span-2">About you<textarea name="bio" rows={3} className={inputClass} defaultValue="High-energy barre and sculpt classes, five years on the east side." /></label>
          <div className="md:col-span-2"><Button>Submit application</Button></div>
        </form>
      </Card>
    </div>
  );
}
