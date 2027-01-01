# Class Cover Exchange

A two-sided marketplace for fitness studios that need a substitute instructor. Pilates, yoga and cycling studios post cover classes, vetted freelance instructors apply, and the studio confirms one and pays through the platform. The payment is held until the class is marked as taught, then the instructor is paid out through Stripe Connect Express and the platform keeps its fee.

Built with Next.js 16 (App Router, Server Actions), TypeScript, PostgreSQL with row-level security in the Supabase model, and Stripe Connect.

> [!NOTE]
> **Test data only.** The studios, the people and every payment in this repository and its
> recording are made up. None of it is real client data.

## Walkthrough

![Walkthrough of Class Cover Exchange: a studio pays for a cover class, an instructor finishes payout setup, and the platform team approves an application, matches a cover and reviews the ledger and webhook log](docs/studio-cover-marketplace-walkthrough.gif)

The recording follows a studio confirming an applicant and paying on the local checkout page, a late cancellation with its partial refund, the public instructor profile, two instructor dashboards (one finishing Stripe Express onboarding, which releases a held payout), a role check that sends an instructor away from an admin page, and the platform team approving an application, matching a cover, reading the ledger after a dispute and redelivering a webhook that is skipped as a duplicate. Every person, studio and payment in it is fictional test data.

## What it does

**Studios**
- Post a cover class with format, time (in the studio's time zone), length and fee.
- Review applicants with their certifications and public profiles, then confirm one and pay by card.
- Mark the class as taught, which releases the instructor's payout.
- Cancel: 24 hours or more before the class refunds in full. Inside 24 hours the instructor keeps a late cancellation fee (half the class fee, less the platform fee) and the rest is refunded.

**Instructors**
- Apply through the application form. The team reviews certifications, sends an independent contractor agreement for e-signature, and approves.
- Browse open covers, apply with a note, withdraw.
- Set up payouts with Stripe Connect Express onboarding and see payout status, earnings, transfers and reversals.
- Public profile page with disciplines, verified certifications and classes covered.

**Platform team**
- Application review: send agreement, approve, reject.
- Matching: match any open cover to an approved instructor, or change the instructor on a booking until it is paid out.
- Ledger of every money movement, held payouts with retry, and dispute handling.
- Webhook log for Stripe, the application form and e-signature, with redelivery to show duplicate handling.
- Email outbox showing every transactional email.

## Run it locally

Requirements: Node.js 24 and npm. No Docker, no Supabase CLI, no Stripe account and no global installs.

```bash
npm install
npm run dev:local
```

Open http://localhost:3410 and sign in from http://localhost:3410/sign-in.

`npm run dev:local` does everything in one process:

1. Starts a real PostgreSQL 17 server from the `embedded-postgres` package, with its data in `.local-db/` (git-ignored) on the first free port from 54330.
2. Rebuilds the `class_cover` database: a small Supabase compatibility layer (`db/local/`), then every file in `supabase/migrations/`.
3. Loads the seed data (`db/seed.ts`), with dates relative to today so every screen has upcoming and past classes.
4. Writes local secrets to `.env.local` on first run and starts Next.js on port 3410.

Ctrl+C stops both the app and the database. Each start rebuilds the database from scratch.

### Seeded accounts

Local sign-in lists these accounts; choosing one issues a signed session token with the same claims Supabase Auth issues.

| Role | Name | Email | What is there |
| --- | --- | --- | --- |
| Studio manager | Test Studio Manager 1 | manager1@classcover.test | Harbor Light Pilates: a paid class ready to mark taught, a class in 10 hours (late cancellation), open covers with applicants |
| Studio manager | Test Studio Manager 2 | manager2@classcover.test | Juniper Flow Yoga: a paid class 4 days out (full refund), a refunded booking, a payout on hold |
| Studio manager | Test Studio Manager 3 | manager3@classcover.test | Cadence Cycle Studio: a booking awaiting payment, a reversed payout |
| Instructor | Test Instructor 1 | instructor1@classcover.test | Payouts active, paid out classes and one reversal |
| Instructor | Test Instructor 2 | instructor2@classcover.test | Payouts active, late cancellation fee received |
| Instructor | Test Instructor 3 | instructor3@classcover.test | Payouts active, cycling and HIIT |
| Instructor | Test Instructor 4 | instructor4@classcover.test | Onboarding incomplete, a taught class waiting on payout setup |
| Instructor | Test Instructor 5 | instructor5@classcover.test | Approved, payouts not set up yet |
| Platform team | Test Admin | admin@classcover.test | Applications at every stage, ledger, webhook log, outbox |

### A full pass through the product

1. As **Test Studio Manager 1**, open *Reformer Flow, Level 2*, confirm Test Instructor 1 and pay on the local checkout page. The booking moves to *Funds held* when the `payment_intent.succeeded` webhook lands.
2. Mark *Reformer Flow, Level 1* as taught. The transfer goes out and the ledger records the payout and the platform fee.
3. Cancel *Reformer Sculpt* (starts in 10 hours): partial refund plus the late cancellation fee to the instructor.
4. As **Test Instructor 4**, continue payout setup and finish it. The `account.updated` webhook releases the payout that was on hold for *Hatha Basics*.
5. As **Test Admin**, open the ledger and simulate a dispute on a paid-out booking: the transfer is reversed. In the webhook log, redeliver an event and watch it get skipped as a duplicate.
6. Submit the form at `/apply`, then in *Applications* send the agreement, open the signing page, sign it and approve the instructor. Their public profile goes live.

## Architecture

### One data path, the same row-level security everywhere

All database access goes through a small server-side layer (`src/lib/db/session.ts`). Each request opens a transaction, switches role with `set local role authenticated` and writes the caller's JWT claims with `set_config('request.jwt.claims', ..., true)`. That is exactly how Supabase's API runs queries, so `auth.uid()` and every policy in `supabase/migrations/` behave the same against the local PostgreSQL and against Supabase Postgres in production.

- `asUser(claims, fn)`: role `authenticated`, filtered by RLS. All reads and all user-initiated writes (posting covers, applying) use it.
- `asAnon(fn)`: role `anon`, used by public pages. Anonymous visitors get column-level grants on public instructor fields only.
- `asService(fn)`: role `service_role`, which bypasses RLS. Used only after the caller has been authorised through an RLS-scoped read, and by signed webhook handlers.

Policies keep studios to their own covers, bookings and payments (charges and refunds only), instructors to open covers and their own bookings and payouts (transfers and reversals only), and platform fees visible to admins only. Policy helpers (`app.is_admin()`, `app.my_studio_ids()`, `app.my_instructor_id()`) are `security definer` functions with a fixed `search_path`. The earnings view uses `security_invoker = true`, so it runs under the caller's policies.

Bookings and money tables are read-only for users. State changes go through guarded transitions in `src/lib/bookings/service.ts` that lock the booking row (`select ... for update`) and check its current status.

**Modes.** `APP_MODE` is the single switch:

| Concern | `APP_MODE=local` | `APP_MODE=hosted` |
| --- | --- | --- |
| Database | Embedded PostgreSQL 17 | Supabase Postgres (`DATABASE_URL`, pooler) |
| Auth | Local token issuer (`jose`, HS256, Supabase claim shape) | Supabase Auth via `@supabase/ssr`, token verified against the project JWKS |
| Payments | `LocalPaymentsSimulator` | `StripeConnectProvider` |
| E-signature | Local signing page | DocuSign eSignature REST API |
| Email | Captured in the outbox | Resend |

### Payments: separate charges and transfers

The studio pays the platform with Stripe Checkout (`payment_intent_data.transfer_group = booking_<id>`). When the class is marked taught, the platform creates a transfer to the instructor's Express account with `source_transaction` set to the original charge and the same `transfer_group`.

Why this model and not destination charges:

- **Funds wait for the class.** A destination charge moves money to the connected account at payment time. Here the money must stay on the platform until the class is taught, which can be days later.
- **The payee can change after payment.** Admins can swap the instructor on a paid booking. With separate transfers the destination is decided at payout time.
- **The payout amount is decided late.** A late cancellation pays the instructor a share of the fee and refunds the rest; a full cancellation pays nothing. Transfers are created for whatever amount the outcome requires.
- **Disputes can claw back.** A dispute after payout reverses the transfer (`transfers.createReversal`).

`source_transaction` ties the transfer to the charge, so the transfer does not depend on the platform's available balance and the money trail stays linked. Separate charges and transfers require the platform and connected accounts to be in the same region (for US platforms, US connected accounts), and the platform pays the Stripe processing fee out of its 15% fee.

Every create call carries an idempotency key derived from the booking (`booking:<id>:transfer`, `booking:<id>:refund`, `booking:<id>:transfer-reversal`, `booking:<id>:checkout`, `instructor:<id>:connect-account`), so a retry, a double click or two concurrent requests can never move money twice. Onboarding links use a per-request key because they expire within minutes.

### Webhooks, de-duplication and the ledger

`/api/webhooks/stripe` verifies the `Stripe-Signature` header with the SDK on the raw body. The event id is inserted into `processed_events` in the same transaction as the event's side effects: a redelivered event is skipped, and an event that fails rolls back entirely so Stripe's retry runs it again. Every delivery, including rejected signatures, is written to `webhook_log`.

Handled events: `account.updated`, `checkout.session.completed`, `payment_intent.succeeded`, `payment_intent.payment_failed`, `transfer.created`, `transfer.reversed`, `refund.created`, `charge.dispute.created`.

`ledger_entries` records every money movement (charge, refund, transfer, transfer reversal, platform fee) with a unique `external_ref`: the Stripe object id. The API-response path and the webhook path both write with `on conflict do nothing`, so whichever arrives first records the movement and the other is a no-op. If an API response is lost, the webhook still records the transfer. `instructor_earnings` is derived from the ledger.

### The local payment simulator

`LocalPaymentsSimulator` implements the same `PaymentsProvider` interface as `StripeConnectProvider`. It stores objects under their idempotency keys (`payments_sim.objects`, local only), and announces each change as a Stripe-shaped event signed with Stripe's own test header helper, delivered to the same `handleStripeWebhook` used in production. The local checkout and onboarding pages are clearly labelled as the simulator and move no money.

### Other integrations

| Integration | Interface | Hosted | Local |
| --- | --- | --- | --- |
| Application form | `handleIntakeWebhook` | Tally webhook, HMAC-SHA256 `Tally-Signature` | `/apply` posts a signed Tally-format submission to the same handler |
| E-signature | `AgreementProvider` | DocuSign envelope from a template, Connect webhook with HMAC `X-DocuSign-Signature-1` | Signing page posts a signed `envelope-completed` event to the same handler |
| Email | `EmailSender` | Resend HTTP API with `Idempotency-Key: outbox:<row id>` | Captured, visible in Admin, Outbox |

Emails are queued in `email_outbox` inside the transaction that caused them, so they only go out if the change commits.

## Project layout

```
supabase/migrations/   schema, RLS policies, helper functions, earnings view
db/local/              Supabase roles, auth schema and auth.uid() for the local database
db/seed.ts             fictional test data
scripts/               dev:local and db:local, embedded PostgreSQL helpers
src/lib/db/            pool and the asUser / asAnon / asService session layer
src/lib/auth/          local token issuer, Supabase token verification, viewer loading
src/lib/payments/      PaymentsProvider, StripeConnectProvider, LocalPaymentsSimulator, webhook handler
src/lib/bookings/      booking state machine, payouts, cancellations, disputes, ledger writer
src/lib/intake/        application form webhook
src/lib/esign/         agreement providers and webhook
src/lib/email/         outbox, Resend sender
src/app/               studio, instructor, admin, public profile and simulator pages; webhook routes
tests/                 Vitest suites
```

## Tests

```bash
npm test          # 32 tests, starts its own throwaway PostgreSQL 17
npm run typecheck
npm run lint
```

- `tests/rls.test.ts`: isolation between studios, instructors, anonymous visitors and admins, run against real PostgreSQL through the same session layer the app uses.
- `tests/money-flow.test.ts`: charge, hold, taught, transfer; full refund; late cancellation split; no cancellation after the class starts; dispute and transfer reversal; duplicate webhook ignored; concurrent and repeated payout retries; held payout released by `account.updated`; declined card.
- `tests/webhook-signatures.test.ts`: Stripe (valid, tampered, wrong secret, stale timestamp, missing header), application form and e-signature signatures, with de-duplication.
- `tests/stripe-provider.test.ts`: the real Stripe SDK against an HTTP-level stub, checking paths, form parameters (`transfer_group`, `source_transaction`, `destination`) and idempotency keys; Resend request shape.
- `tests/pricing.test.ts`: fee and cancellation boundaries.

## Going live

1. Create a Supabase project and apply the migrations with `supabase db push` (or run the files in `supabase/migrations/` in order).
2. Set `APP_MODE=hosted` and the hosted variables in `.env.template`. `DATABASE_URL` is the pooler connection string (transaction mode). The connecting role must be able to `set role` to `anon`, `authenticated` and `service_role`, which the default `postgres` role can.
3. In Stripe, enable Connect with Express accounts. Add two webhook endpoints pointing at `/api/webhooks/stripe`: one for events on your account (payments, refunds, transfers, disputes) and one for events on connected accounts (`account.updated`). Put their signing secrets in `STRIPE_WEBHOOK_SECRET` and `STRIPE_CONNECT_WEBHOOK_SECRET`; the handler accepts either.
4. Point the Tally form webhook to `/api/webhooks/intake` and the DocuSign Connect configuration to `/api/webhooks/esign`, each with its signing secret.

## Test data

Every person, studio, booking, payment and email in this repository is fictional test data. Names such as "Test Studio Manager 1" and "Test Instructor 1" are placeholders, email addresses use the reserved `.test` domain, and the IP address in the webhook log comes from the 192.0.2.0/24 documentation range. Payment and account ids with `_sim_` are produced by the local simulator and do not exist at Stripe.

## License

Proprietary. The code is public to read; no permission is granted to use, copy, modify or distribute it without written permission. See [LICENSE](LICENSE).
