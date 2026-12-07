import { signInLocal, signInWithEmail } from "@/app/actions/auth";
import { Button, Card, Notice, PageHeader, inputClass } from "@/components/ui";
import { asService } from "@/lib/db/session";
import { appMode } from "@/lib/env";

interface Account { id: string; display_name: string; email: string; account_type: string }

const GROUPS = [
  { type: "studio", title: "Studio managers" },
  { type: "instructor", title: "Instructors" },
  { type: "admin", title: "Platform team" },
];

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ notice?: string; error?: string }> }) {
  const { notice, error } = await searchParams;
  if (appMode() === "hosted") {
    return (
      <div className="mx-auto max-w-md">
        <PageHeader title="Sign in" subtitle="We'll email you a secure sign-in link." />
        <Notice notice={notice} error={error} />
        <Card>
          <form action={signInWithEmail} className="space-y-3">
            <input name="email" type="email" required placeholder="you@yourstudio.test" className={inputClass} />
            <Button>Email me a link</Button>
          </form>
        </Card>
      </div>
    );
  }
  // Local mode: accounts come from the seed data; tokens are issued by the local issuer.
  const accounts = await asService((db) =>
    db.query<Account>("select id, display_name, email, account_type from public.profiles order by account_type, display_name"),
  );
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Sign in" subtitle="Local mode: pick an account. Each sign-in issues a token with the same claims Supabase Auth issues." />
      <Notice notice={notice} error={error} />
      <div className="grid gap-4 md:grid-cols-3">
        {GROUPS.map((group) => (
          <Card key={group.type} title={group.title}>
            <ul className="space-y-2">
              {accounts.filter((a) => a.account_type === group.type).map((account) => (
                <li key={account.id}>
                  <form action={signInLocal}>
                    <input type="hidden" name="userId" value={account.id} />
                    <button type="submit" className="w-full rounded-lg px-3 py-2 text-left ring-1 ring-stone-200 hover:bg-stone-50">
                      <div className="text-sm font-medium text-stone-900">{account.display_name}</div>
                      <div className="text-xs text-stone-500">{account.email}</div>
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
    </div>
  );
}
