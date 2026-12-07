import Link from "next/link";
import { asAnon } from "@/lib/db/session";

interface PublicInstructor { slug: string; display_name: string; headline: string; city: string; years_teaching: number; disciplines: string[] }

export default async function HomePage() {
  const instructors = await asAnon((db) =>
    db.query<PublicInstructor>(
      "select slug, display_name, headline, city, years_teaching, disciplines from public.instructors where status = 'approved' order by years_teaching desc limit 6",
    ),
  );
  return (
    <div className="space-y-10">
      <section className="rounded-2xl bg-brand-900 px-8 py-12 text-white">
        <p className="text-sm font-medium uppercase tracking-wide text-emerald-200">For Pilates, yoga and cycling studios</p>
        <h1 className="mt-3 max-w-2xl text-4xl font-semibold tracking-tight">Cover any class with a vetted substitute instructor.</h1>
        <p className="mt-4 max-w-2xl text-emerald-50/90">
          Post the class, pick from qualified applicants and pay through the platform. Your payment is held until the class is taught,
          then the instructor is paid out automatically.
        </p>
        <div className="mt-6 flex gap-3">
          <Link href="/sign-in" className="rounded-lg bg-white px-4 py-2 text-sm font-semibold text-brand-900">Sign in</Link>
          <Link href="/apply" className="rounded-lg px-4 py-2 text-sm font-semibold text-white ring-1 ring-white/40">Apply to teach</Link>
        </div>
      </section>
      <section className="grid gap-4 md:grid-cols-3">
        {[
          ["Post a cover", "Class, time and fee. Approved instructors who teach that format see it right away."],
          ["Confirm and pay", "Choose an applicant and pay by card. Funds stay on hold until the class is marked taught."],
          ["Payouts handled", "Instructors are paid through Stripe Connect. Cancel 24 hours ahead for a full refund."],
        ].map(([title, text]) => (
          <div key={title} className="rounded-xl border border-stone-200 bg-white p-5">
            <h2 className="font-semibold text-stone-900">{title}</h2>
            <p className="mt-1 text-sm text-stone-600">{text}</p>
          </div>
        ))}
      </section>
      <section>
        <h2 className="mb-3 text-lg font-semibold text-stone-900">Instructors on the platform</h2>
        <div className="grid gap-4 md:grid-cols-3">
          {instructors.map((instructor) => (
            <Link key={instructor.slug} href={`/instructors/${instructor.slug}`} className="rounded-xl border border-stone-200 bg-white p-5 hover:border-brand-600">
              <div className="font-semibold text-stone-900">{instructor.display_name}</div>
              <div className="text-sm text-stone-600">{instructor.headline}</div>
              <div className="mt-2 text-xs text-stone-500">{instructor.city} · {instructor.years_teaching} years teaching</div>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
