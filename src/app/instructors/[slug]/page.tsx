import { notFound } from "next/navigation";
import { Card, PageHeader, Stat } from "@/components/ui";
import { asAnon } from "@/lib/db/session";
import { countOf, shortDate } from "@/lib/format";

interface PublicProfile { id: string; display_name: string; headline: string; bio: string; city: string; disciplines: string[]; certifications: string[]; years_teaching: number; approved_at: Date }

/** Public page, read as the anon role: only approved instructors and only public columns are visible. */
export default async function InstructorProfile({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const data = await asAnon(async (db) => {
    const profile = await db.maybeOne<PublicProfile>(
      `select id, display_name, headline, bio, city, disciplines, certifications, years_teaching, approved_at
       from public.instructors where slug = $1 and status = 'approved'`,
      [slug],
    );
    if (!profile) return null;
    const stats = await db.one<{ classes_covered: number; studios_served: number }>("select * from app.instructor_public_stats($1)", [profile.id]);
    return { profile, stats };
  });
  if (!data) notFound();
  const { profile, stats } = data;
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title={profile.display_name} subtitle={`${profile.headline} · ${profile.city}`} />
      <div className="mb-6 grid gap-4 md:grid-cols-3">
        <Stat label="Classes covered" value={stats.classes_covered} />
        <Stat label="Studios" value={stats.studios_served} />
        <Stat label="Teaching" value={countOf(profile.years_teaching, "yr")} hint={`Approved ${shortDate(profile.approved_at)}`} />
      </div>
      <Card title="About">
        <p className="text-sm leading-6 text-stone-700">{profile.bio}</p>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-500">Teaches</h3>
            <ul className="mt-1 flex flex-wrap gap-2">{profile.disciplines.map((d) => <li key={d} className="rounded-full bg-brand-50 px-2 py-0.5 text-xs text-brand-700">{d}</li>)}</ul>
          </div>
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-500">Verified certifications</h3>
            <ul className="mt-1 space-y-1 text-sm text-stone-700">{profile.certifications.map((c) => <li key={c}>{c}</li>)}</ul>
          </div>
        </div>
      </Card>
    </div>
  );
}
