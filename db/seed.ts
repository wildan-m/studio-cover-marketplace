import { randomUUID } from "node:crypto";
import type pg from "pg";

/**
 * Local and test data. Every person, studio and record here is fictional; email
 * addresses use the reserved .test domain and IP addresses come from 192.0.2.0/24.
 * Dates are relative to now so the dashboards always have upcoming classes.
 */

const HOUR = 3_600_000;
const at = (hours: number) => new Date(Date.now() + hours * HOUR);
/** Class start times land on the half hour, like a real timetable. */
const slot = (hours: number) => new Date(Math.round((Date.now() + hours * HOUR) / (HOUR / 2)) * (HOUR / 2));
const fee = (cents: number) => Math.round((cents * 1500) / 10_000);

type Kind = "admin" | "studio" | "instructor";
interface Person { key: string; kind: Kind; name: string; email: string }

const PEOPLE: Person[] = [
  { key: "admin", kind: "admin", name: "Test Admin", email: "admin@classcover.test" },
  { key: "m1", kind: "studio", name: "Test Studio Manager 1", email: "manager1@classcover.test" },
  { key: "m2", kind: "studio", name: "Test Studio Manager 2", email: "manager2@classcover.test" },
  { key: "m3", kind: "studio", name: "Test Studio Manager 3", email: "manager3@classcover.test" },
  { key: "i1", kind: "instructor", name: "Test Instructor 1", email: "instructor1@classcover.test" },
  { key: "i2", kind: "instructor", name: "Test Instructor 2", email: "instructor2@classcover.test" },
  { key: "i3", kind: "instructor", name: "Test Instructor 3", email: "instructor3@classcover.test" },
  { key: "i4", kind: "instructor", name: "Test Instructor 4", email: "instructor4@classcover.test" },
  { key: "i5", kind: "instructor", name: "Test Instructor 5", email: "instructor5@classcover.test" },
];

const STUDIOS = [
  { key: "harbor", slug: "harbor-light-pilates", name: "Harbor Light Pilates", neighbourhood: "Pearl District", manager: "m1" },
  { key: "juniper", slug: "juniper-flow-yoga", name: "Juniper Flow Yoga", neighbourhood: "Alberta Arts", manager: "m2" },
  { key: "cadence", slug: "cadence-cycle-studio", name: "Cadence Cycle Studio", neighbourhood: "Sellwood", manager: "m3" },
];

const INSTRUCTORS = [
  { key: "i1", headline: "Reformer and mat Pilates, barre", disciplines: ["Reformer Pilates", "Mat Pilates", "Barre"], certifications: ["Comprehensive Pilates certification (450 hours)", "Reformer teacher training"], years: 8, payout: "active",
    bio: "Former dancer who teaches precise, upbeat reformer classes. Comfortable with mixed levels and pre or postnatal clients." },
  { key: "i2", headline: "Vinyasa and yin yoga", disciplines: ["Vinyasa Yoga", "Yin Yoga"], certifications: ["500-hour yoga teacher training"], years: 6, payout: "active",
    bio: "Breath-led vinyasa with clear cueing, and slow yin sessions for evening schedules." },
  { key: "i3", headline: "Indoor cycling and HIIT", disciplines: ["Indoor Cycling", "HIIT"], certifications: ["Indoor cycling instructor certification", "Group fitness instructor certification"], years: 4, payout: "active",
    bio: "Rhythm rides built on music, and short interval sessions for early mornings." },
  { key: "i4", headline: "Hot and vinyasa yoga", disciplines: ["Hot Yoga", "Vinyasa Yoga"], certifications: ["200-hour yoga teacher training"], years: 3, payout: "pending",
    bio: "Heated flow classes with a steady pace and plenty of options for newer students." },
  { key: "i5", headline: "Mat Pilates and barre", disciplines: ["Mat Pilates", "Barre"], certifications: ["Mat Pilates certification"], years: 2, payout: "none",
    bio: "Small-equipment mat work and barre with a focus on form." },
];

interface CoverSeed {
  key: string; studio: string; title: string; discipline: string; hours: number; minutes: number; cents: number;
  status: "open" | "matched" | "closed" | "cancelled"; applicants?: string[]; notes?: string;
  booking?: {
    instructor: string; status: string; matchedBy?: "studio" | "admin"; paidHoursAgo?: number; cancelHours?: number;
    late?: boolean; hold?: string;
  };
}

const COVERS: CoverSeed[] = [
  // Open covers waiting for applicants or a decision.
  { key: "c-open-1", studio: "harbor", title: "Reformer Flow, Level 2", discipline: "Reformer Pilates", hours: 74, minutes: 50, cents: 8500, status: "open", applicants: ["i1", "i5"], notes: "Springs are labelled; arrive 15 minutes early for a walkthrough." },
  { key: "c-open-2", studio: "juniper", title: "Vinyasa 60", discipline: "Vinyasa Yoga", hours: 122, minutes: 60, cents: 7000, status: "open", applicants: ["i2", "i4"] },
  { key: "c-open-3", studio: "cadence", title: "Rhythm Ride 45", discipline: "Indoor Cycling", hours: 50, minutes: 45, cents: 6500, status: "open", notes: "Playlist access is shared the day before." },
  { key: "c-open-4", studio: "harbor", title: "Mat Pilates Fundamentals", discipline: "Mat Pilates", hours: 218, minutes: 55, cents: 6000, status: "open", applicants: ["i5"] },
  { key: "c-open-5", studio: "juniper", title: "Yin and Restore", discipline: "Yin Yoga", hours: 146, minutes: 75, cents: 7500, status: "open" },
  { key: "c-open-6", studio: "cadence", title: "HIIT Express", discipline: "HIIT", hours: 98, minutes: 30, cents: 5500, status: "open", applicants: ["i3"] },
  // Bookings at every stage.
  { key: "b-paid-1", studio: "harbor", title: "Reformer Express 45", discipline: "Reformer Pilates", hours: -290, minutes: 45, cents: 8000, status: "closed", booking: { instructor: "i1", status: "paid_out", paidHoursAgo: 300 } },
  { key: "b-paid-2", studio: "juniper", title: "Slow Flow 75", discipline: "Vinyasa Yoga", hours: -218, minutes: 75, cents: 9000, status: "closed", booking: { instructor: "i2", status: "paid_out", paidHoursAgo: 240 } },
  { key: "b-paid-3", studio: "cadence", title: "Climb and Sprint", discipline: "Indoor Cycling", hours: -146, minutes: 45, cents: 7000, status: "closed", booking: { instructor: "i3", status: "paid_out", paidHoursAgo: 170 } },
  { key: "b-paid-4", studio: "harbor", title: "Tower Class", discipline: "Reformer Pilates", hours: -98, minutes: 50, cents: 8500, status: "closed", booking: { instructor: "i1", status: "paid_out", paidHoursAgo: 120 } },
  { key: "b-reversed", studio: "cadence", title: "Endurance Ride 60", discipline: "Indoor Cycling", hours: -362, minutes: 60, cents: 7500, status: "closed", booking: { instructor: "i1", status: "reversed", paidHoursAgo: 380, matchedBy: "admin" } },
  { key: "b-refunded", studio: "juniper", title: "Breath and Flow", discipline: "Vinyasa Yoga", hours: 50, minutes: 60, cents: 7000, status: "cancelled", booking: { instructor: "i2", status: "cancelled_refunded", paidHoursAgo: 96, cancelHours: -48 } },
  { key: "b-late", studio: "harbor", title: "Barre Burn", discipline: "Barre", hours: -22, minutes: 45, cents: 8000, status: "cancelled", booking: { instructor: "i2", status: "cancelled_late", paidHoursAgo: 120, cancelHours: -30, late: true } },
  { key: "b-held-past", studio: "harbor", title: "Reformer Flow, Level 1", discipline: "Reformer Pilates", hours: -20, minutes: 50, cents: 8500, status: "matched", booking: { instructor: "i1", status: "funds_held", paidHoursAgo: 72 } },
  { key: "b-held-future", studio: "juniper", title: "Power Vinyasa", discipline: "Vinyasa Yoga", hours: 98, minutes: 60, cents: 7500, status: "matched", booking: { instructor: "i2", status: "funds_held", paidHoursAgo: 20 } },
  { key: "b-held-soon", studio: "harbor", title: "Reformer Sculpt", discipline: "Reformer Pilates", hours: 10, minutes: 45, cents: 8000, status: "matched", booking: { instructor: "i1", status: "funds_held", paidHoursAgo: 40 } },
  { key: "b-awaiting", studio: "cadence", title: "Tempo Ride", discipline: "Indoor Cycling", hours: 74, minutes: 45, cents: 6500, status: "matched", booking: { instructor: "i3", status: "awaiting_payment", matchedBy: "admin" } },
  { key: "b-taught-held", studio: "juniper", title: "Hatha Basics", discipline: "Hot Yoga", hours: -44, minutes: 60, cents: 7000, status: "closed", booking: { instructor: "i4", status: "taught", paidHoursAgo: 96, hold: "Waiting on instructor payout setup" } },
];

export async function seed(client: pg.Client): Promise<void> {
  await client.query("begin");
  try {
    const users = new Map<string, string>();
    for (const person of PEOPLE) {
      const id = randomUUID();
      users.set(person.key, id);
      await client.query("insert into auth.users (id, email) values ($1, $2)", [id, person.email]);
      await client.query("insert into public.profiles (id, account_type, display_name, email) values ($1, $2, $3, $4)", [id, person.kind, person.name, person.email]);
    }

    const studios = new Map<string, string>();
    for (const studio of STUDIOS) {
      const row = await client.query<{ id: string }>(
        "insert into public.studios (slug, name, neighbourhood, city) values ($1, $2, $3, 'Portland, OR') returning id",
        [studio.slug, studio.name, studio.neighbourhood],
      );
      studios.set(studio.key, row.rows[0].id);
      await client.query("insert into public.studio_members (studio_id, user_id, member_role) values ($1, $2, 'owner')", [row.rows[0].id, users.get(studio.manager)]);
      await client.query("insert into public.studio_billing (studio_id, billing_email, stripe_customer_id) values ($1, $2, $3)", [row.rows[0].id, `billing+${studio.slug}@classcover.test`, `cus_sim_${studio.key}`]);
    }

    const instructors = new Map<string, string>();
    for (const [index, seedInstructor] of INSTRUCTORS.entries()) {
      const person = PEOPLE.find((p) => p.key === seedInstructor.key) as Person;
      const application = await client.query<{ id: string }>(
        `insert into public.instructor_applications (source, source_submission_id, full_name, email, city, disciplines, certifications, years_teaching, bio, status, user_id, reviewed_by, reviewed_at, received_at)
         values ('tally', $1, $2, $3, 'Portland, OR', $4, $5, $6, $7, 'approved', $8, $9, now() - interval '40 days', now() - interval '45 days') returning id`,
        [`seed-${index + 1}`, person.name, person.email, seedInstructor.disciplines, seedInstructor.certifications, seedInstructor.years, seedInstructor.bio, users.get(person.key), users.get("admin")],
      );
      await client.query(
        "insert into public.agreement_envelopes (application_id, provider, envelope_id, status, sent_at, completed_at) values ($1, 'local', $2, 'completed', now() - interval '44 days', now() - interval '43 days')",
        [application.rows[0].id, `env_local_seed_${index + 1}`],
      );
      const row = await client.query<{ id: string }>(
        `insert into public.instructors (user_id, application_id, slug, display_name, headline, bio, city, disciplines, certifications, years_teaching, approved_at)
         values ($1, $2, $3, $4, $5, $6, 'Portland, OR', $7, $8, $9, now() - interval '40 days') returning id`,
        [users.get(person.key), application.rows[0].id, `test-instructor-${index + 1}`, person.name, seedInstructor.headline, seedInstructor.bio, seedInstructor.disciplines, seedInstructor.certifications, seedInstructor.years],
      );
      instructors.set(person.key, row.rows[0].id);
      if (seedInstructor.payout !== "none") {
        const active = seedInstructor.payout === "active";
        await client.query(
          `insert into public.instructor_payout_accounts (instructor_id, stripe_account_id, details_submitted, transfers_active, payouts_enabled, requirements_due, disabled_reason)
           values ($1, $2, true, $3, $3, $4, $5)`,
          [row.rows[0].id, `acct_sim_seed_${person.key}`, active, active ? [] : ["external_account"], active ? null : "requirements.past_due"],
        );
        // The simulator knows these accounts, so onboarding can be completed from the app.
        await client.query(
          "insert into payments_sim.objects (id, kind, idempotency_key, data) values ($1, 'account', $2, $3)",
          [`acct_sim_seed_${person.key}`, `instructor:${row.rows[0].id}:connect-account`, JSON.stringify({
            id: `acct_sim_seed_${person.key}`, object: "account", type: "express", email: person.email, details_submitted: true,
            payouts_enabled: active, capabilities: { transfers: active ? "active" : "pending" },
            requirements: { currently_due: active ? [] : ["external_account"], disabled_reason: active ? null : "requirements.past_due" },
            metadata: { instructor_id: row.rows[0].id },
          })],
        );
      }
    }

    // Applications in the review pipeline.
    const pipeline = [
      { n: 1, status: "received", disciplines: ["Indoor Cycling"], certs: ["Indoor cycling instructor certification"], years: 3, hoursAgo: 3, envelope: null },
      { n: 2, status: "agreement_sent", disciplines: ["Barre", "Mat Pilates"], certs: ["Barre instructor certification"], years: 5, hoursAgo: 30, envelope: "sent" },
      { n: 3, status: "agreement_signed", disciplines: ["Vinyasa Yoga", "Hot Yoga"], certs: ["200-hour yoga teacher training", "CPR and AED"], years: 4, hoursAgo: 52, envelope: "completed" },
      { n: 4, status: "rejected", disciplines: ["HIIT"], certs: ["Online HIIT course"], years: 1, hoursAgo: 100, envelope: null },
    ];
    for (const item of pipeline) {
      const application = await client.query<{ id: string }>(
        `insert into public.instructor_applications (source, source_submission_id, full_name, email, city, disciplines, certifications, years_teaching, bio, status, review_note, reviewed_by, reviewed_at, received_at)
         values ('tally', $1, $2, $3, 'Portland, OR', $4, $5, $6, $7, $8, $9, $10, $11, $12) returning id`,
        [`seed-applicant-${item.n}`, `Test Applicant ${item.n}`, `applicant${item.n}@classcover.test`, item.disciplines, item.certs, item.years,
          "Teaching weekday mornings and weekends across the east side.", item.status,
          item.status === "rejected" ? "Certification could not be verified." : null,
          item.status === "received" ? null : users.get("admin"), item.status === "received" ? null : at(-item.hoursAgo + 2), at(-item.hoursAgo)],
      );
      if (item.envelope) {
        await client.query(
          "insert into public.agreement_envelopes (application_id, provider, envelope_id, status, sent_at, completed_at) values ($1, 'local', $2, $3, $4, $5)",
          [application.rows[0].id, `env_local_seed_applicant_${item.n}`, item.envelope, at(-item.hoursAgo + 2), item.envelope === "completed" ? at(-item.hoursAgo + 20) : null],
        );
      }
    }

    const webhookRows: { provider: string; eventId: string | null; type: string | null; outcome: string; detail: string; hoursAgo: number; payload?: unknown }[] = [];

    for (const cover of COVERS) {
      const studioId = studios.get(cover.studio) as string;
      const manager = STUDIOS.find((s) => s.key === cover.studio)?.manager as string;
      const row = await client.query<{ id: string }>(
        `insert into public.covers (studio_id, title, discipline, starts_at, duration_minutes, fee_cents, notes, status, created_by, created_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id`,
        [studioId, cover.title, cover.discipline, slot(cover.hours), cover.minutes, cover.cents, cover.notes ?? "", cover.status, users.get(manager),
          at(Math.min(cover.hours, 0) - 200)],
      );
      const coverId = row.rows[0].id;
      for (const applicant of cover.applicants ?? []) {
        await client.query("insert into public.cover_applications (cover_id, instructor_id, message, created_at) values ($1, $2, $3, $4)", [
          coverId, instructors.get(applicant), applicant === "i1" ? "Taught this format at two studios this year; happy to follow your class plan." : "Available and familiar with the format.", at(-6),
        ]);
      }
      const b = cover.booking;
      if (!b) continue;
      const instructorId = instructors.get(b.instructor) as string;
      await client.query("insert into public.cover_applications (cover_id, instructor_id, message, status, created_at) values ($1, $2, 'Available.', 'accepted', $3)", [coverId, instructorId, at(-(b.paidHoursAgo ?? 30) - 4)]);
      const bookingId = randomUUID();
      const key = cover.key.replace(/-/g, "_");
      const charge = `ch_sim_seed_${key}`;
      const pi = `pi_sim_seed_${key}`;
      const transfer = `tr_sim_seed_${key}`;
      const paid = b.status !== "awaiting_payment";
      let platformFee = fee(cover.cents);
      let refunded = 0;
      let instructorPaid = 0;
      let reversed = 0;
      if (b.status === "cancelled_refunded") { refunded = cover.cents; platformFee = 0; }
      if (b.status === "cancelled_late") { refunded = cover.cents / 2; platformFee = fee(cover.cents / 2); instructorPaid = cover.cents / 2 - platformFee; }
      if (b.status === "paid_out" || b.status === "reversed") instructorPaid = cover.cents - platformFee;
      if (b.status === "reversed") reversed = instructorPaid;
      const hasTransfer = instructorPaid > 0;
      await client.query(
        `insert into public.bookings (id, cover_id, studio_id, instructor_id, status, fee_cents, platform_fee_cents, transfer_group, checkout_session_id, payment_intent_id, charge_id, transfer_id,
           payout_hold_reason, matched_by, refunded_cents, instructor_paid_cents, reversed_cents, confirmed_at, paid_at, taught_at, paid_out_at, cancelled_at, created_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $18)`,
        [bookingId, coverId, studioId, instructorId, b.status, cover.cents, platformFee, `booking_${bookingId}`,
          `cs_sim_seed_${key}`, paid ? pi : null, paid ? charge : null, hasTransfer ? transfer : null, b.hold ?? null, b.matchedBy ?? "studio",
          refunded, instructorPaid, reversed, at(-(b.paidHoursAgo ?? 6) - 2), paid ? at(-(b.paidHoursAgo ?? 0)) : null,
          ["paid_out", "reversed", "taught"].includes(b.status) ? at(cover.hours + 1) : null,
          hasTransfer ? at(b.status === "cancelled_late" ? (b.cancelHours ?? 0) : cover.hours + 1) : null,
          b.cancelHours !== undefined ? at(b.cancelHours) : null],
      );
      const ledger = async (kind: string, amount: number, ref: string, memo: string, hours: number) =>
        client.query(
          "insert into public.ledger_entries (booking_id, studio_id, instructor_id, kind, amount_cents, external_ref, memo, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8)",
          [bookingId, studioId, instructorId, kind, amount, ref, memo, at(hours)],
        );
      if (paid) {
        await ledger("charge", cover.cents, charge, `Studio payment for ${cover.title}`, -(b.paidHoursAgo ?? 0));
        webhookRows.push({ provider: "stripe", eventId: `evt_sim_seed_pi_${key}`, type: "payment_intent.succeeded", outcome: "processed", detail: `Booking ${bookingId} paid, funds held`, hoursAgo: b.paidHoursAgo ?? 0,
          payload: { id: `evt_sim_seed_pi_${key}`, object: "event", type: "payment_intent.succeeded", data: { object: { id: pi, object: "payment_intent", amount: cover.cents, amount_received: cover.cents, currency: "usd", latest_charge: charge, transfer_group: `booking_${bookingId}`, metadata: { booking_id: bookingId } } } } });
      }
      if (b.status === "cancelled_refunded" || b.status === "cancelled_late") {
        await ledger("refund", refunded, `re_sim_seed_${key}`, b.late ? `Partial refund, ${cover.title} cancelled late` : `Full refund, ${cover.title} cancelled in time`, b.cancelHours ?? 0);
      }
      if (hasTransfer) {
        const when = b.status === "cancelled_late" ? (b.cancelHours ?? 0) : cover.hours + 1;
        await ledger("transfer", instructorPaid, transfer, b.status === "cancelled_late" ? `Late cancellation fee for ${cover.title}` : `Payout for ${cover.title}`, when);
        await ledger("platform_fee", platformFee, `platform_fee:${transfer}`, `Platform fee on ${cover.title}`, when);
        webhookRows.push({ provider: "stripe", eventId: `evt_sim_seed_tr_${key}`, type: "transfer.created", outcome: "processed", detail: `Transfer ${transfer} recorded`, hoursAgo: -when });
      }
      if (b.status === "reversed") {
        await ledger("transfer_reversal", reversed, `trr_sim_seed_${key}`, `Payout reversed after a disputed payment for ${cover.title}`, cover.hours + 120);
        webhookRows.push({ provider: "stripe", eventId: `evt_sim_seed_dp_${key}`, type: "charge.dispute.created", outcome: "processed", detail: `Dispute dp_sim_seed_${key}: reversed ${transfer}`, hoursAgo: -(cover.hours + 120) });
      }
    }

    webhookRows.push(
      { provider: "stripe", eventId: "evt_sim_seed_acct_i1", type: "account.updated", outcome: "processed", detail: "Account acct_sim_seed_i1: transfers active, 0 held payout(s) released", hoursAgo: 900 },
      { provider: "stripe", eventId: "evt_sim_seed_acct_i4", type: "account.updated", outcome: "processed", detail: "Account acct_sim_seed_i4: transfers not active, 0 held payout(s) released", hoursAgo: 200 },
      { provider: "stripe", eventId: "evt_sim_seed_pi_b_paid_4", type: "payment_intent.succeeded", outcome: "duplicate", detail: "Already processed; skipped", hoursAgo: 119 },
      { provider: "stripe", eventId: null, type: null, outcome: "rejected", detail: "Signature check failed: No signatures found matching the expected signature for payload (request from 192.0.2.44)", hoursAgo: 60 },
      { provider: "tally", eventId: "seed-tally-applicant-1", type: "FORM_RESPONSE", outcome: "processed", detail: "Application from Test Applicant 1", hoursAgo: 3 },
      { provider: "esign", eventId: "env_local_seed_applicant_3:envelope-completed", type: "envelope-completed", outcome: "processed", detail: "Envelope env_local_seed_applicant_3 completed", hoursAgo: 32 },
    );
    for (const row of webhookRows.sort((a, b) => b.hoursAgo - a.hoursAgo)) {
      if (row.eventId && row.outcome === "processed") {
        await client.query("insert into public.processed_events (provider, event_id, event_type, processed_at) values ($1, $2, $3, $4) on conflict do nothing", [row.provider, row.eventId, row.type, at(-row.hoursAgo)]);
      }
      await client.query(
        "insert into public.webhook_log (provider, event_id, event_type, outcome, detail, payload, received_at) values ($1, $2, $3, $4, $5, $6, $7)",
        [row.provider, row.eventId, row.type, row.outcome, row.detail, row.payload ? JSON.stringify(row.payload) : null, at(-row.hoursAgo)],
      );
    }

    const emails = [
      { to: "manager1@classcover.test", subject: "Payment received for Reformer Sculpt", template: "payment_received", text: "We received $80.00 for Reformer Sculpt. The funds are held until the class is marked as taught.", hoursAgo: 40 },
      { to: "instructor1@classcover.test", subject: "Payout sent: $72.25", template: "payout_sent", text: "$72.25 for Tower Class at Harbor Light Pilates is on its way to your bank account.", hoursAgo: 97 },
      { to: "instructor2@classcover.test", subject: "Barre Burn was cancelled", template: "booking_cancelled_instructor", text: "Harbor Light Pilates cancelled Barre Burn inside 24 hours. You receive a late cancellation fee of $34.00.", hoursAgo: 30 },
      { to: "instructor4@classcover.test", subject: "Finish payout setup to get paid", template: "payout_setup_needed", text: "$59.50 for Hatha Basics is ready for you. Finish payout setup in your dashboard and it will be sent automatically.", hoursAgo: 43 },
      { to: "applicant2@classcover.test", subject: "Your contractor agreement is ready to sign", template: "agreement_sent", text: "Please review and sign your independent contractor agreement: http://localhost:3410/local-esign/env_local_seed_applicant_2", hoursAgo: 28 },
      { to: "applicant1@classcover.test", subject: "We received your instructor application", template: "application_received", text: "Thanks Test Applicant 1. Our team reviews certifications within two business days.", hoursAgo: 3 },
    ];
    for (const email of emails) {
      await client.query(
        "insert into public.email_outbox (to_address, subject, template, body_text, status, created_at, sent_at) values ($1, $2, $3, $4, 'captured', $5, $5)",
        [email.to, email.subject, email.template, email.text, at(-email.hoursAgo)],
      );
    }
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
}
