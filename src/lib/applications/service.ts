import type { Viewer } from "@/lib/auth/types";
import { ensureAuthUser } from "@/lib/auth/accounts";
import { asService } from "@/lib/db/session";
import { dispatchOutbox, queueEmail } from "@/lib/email/outbox";
import { appUrl } from "@/lib/env";
import { getAgreementProvider } from "@/lib/esign/provider";

export class ApplicationError extends Error {}

function assertAdmin(viewer: Viewer) {
  if (viewer.accountType !== "admin") throw new ApplicationError("Only admins can review applications");
}

interface ApplicationRow {
  id: string;
  full_name: string;
  email: string;
  city: string;
  disciplines: string[];
  certifications: string[];
  years_teaching: number;
  bio: string;
  status: string;
}

export async function sendAgreement(viewer: Viewer, applicationId: string): Promise<void> {
  assertAdmin(viewer);
  const application = await asService((db) =>
    db.maybeOne<ApplicationRow>("select * from public.instructor_applications where id = $1", [applicationId]),
  );
  if (!application) throw new ApplicationError("Application not found");
  if (application.status !== "received") throw new ApplicationError("The agreement has already been sent");
  const provider = getAgreementProvider();
  const envelope = await provider.sendAgreement({ applicationId, signerName: application.full_name, signerEmail: application.email });
  await asService(async (db) => {
    await db.query(
      "insert into public.agreement_envelopes (application_id, provider, envelope_id, status) values ($1, $2, $3, 'sent')",
      [applicationId, provider.name, envelope.envelopeId],
    );
    await db.query(
      "update public.instructor_applications set status = 'agreement_sent', reviewed_by = $2, reviewed_at = now() where id = $1",
      [applicationId, viewer.userId],
    );
    await queueEmail(db, {
      to: application.email,
      subject: "Your contractor agreement is ready to sign",
      template: "agreement_sent",
      text: envelope.signingUrl
        ? `Please review and sign your independent contractor agreement: ${appUrl()}${envelope.signingUrl}`
        : "Please review and sign your independent contractor agreement from the email our signing partner just sent you.",
    });
  });
  await dispatchOutbox();
}

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
}

export async function approveApplication(viewer: Viewer, applicationId: string): Promise<{ slug: string }> {
  assertAdmin(viewer);
  const application = await asService((db) =>
    db.maybeOne<ApplicationRow>("select * from public.instructor_applications where id = $1", [applicationId]),
  );
  if (!application) throw new ApplicationError("Application not found");
  if (application.status !== "agreement_signed") throw new ApplicationError("Approve only after the agreement is signed");
  const userId = await ensureAuthUser(application.email);
  const result = await asService(async (db) => {
    await db.query(
      `insert into public.profiles (id, account_type, display_name, email) values ($1, 'instructor', $2, $3)
       on conflict (id) do nothing`,
      [userId, application.full_name, application.email],
    );
    const base = slugify(application.full_name) || "instructor";
    const taken = await db.query("select 1 from public.instructors where slug = $1", [base]);
    const slug = taken.length ? `${base}-${applicationId.slice(0, 4)}` : base;
    await db.query(
      `insert into public.instructors (user_id, application_id, slug, display_name, headline, bio, city, disciplines, certifications, years_teaching)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [userId, applicationId, slug, application.full_name, application.disciplines.join(" · "), application.bio,
        application.city, application.disciplines, application.certifications, application.years_teaching],
    );
    await db.query(
      "update public.instructor_applications set status = 'approved', user_id = $2, reviewed_by = $3, reviewed_at = now() where id = $1",
      [applicationId, userId, viewer.userId],
    );
    await queueEmail(db, {
      to: application.email,
      subject: "You're approved to teach covers",
      template: "application_approved",
      text: `Welcome aboard. Sign in at ${appUrl()}/sign-in, set up payouts, and start applying for cover classes.`,
    });
    return { slug };
  });
  await dispatchOutbox();
  return result;
}

export async function rejectApplication(viewer: Viewer, applicationId: string, note: string): Promise<void> {
  assertAdmin(viewer);
  const updated = await asService(async (db) => {
    const row = await db.maybeOne<{ email: string; full_name: string }>(
      `update public.instructor_applications set status = 'rejected', review_note = $2, reviewed_by = $3, reviewed_at = now()
       where id = $1 and status <> 'approved' returning email, full_name`,
      [applicationId, note.trim().slice(0, 500), viewer.userId],
    );
    if (row) {
      await queueEmail(db, {
        to: row.email,
        subject: "Your instructor application",
        template: "application_rejected",
        text: `Thanks for applying, ${row.full_name}. We can't approve your application right now.${note ? ` ${note}` : ""}`,
      });
    }
    return row;
  });
  if (!updated) throw new ApplicationError("Application not found or already approved");
  await dispatchOutbox();
}
