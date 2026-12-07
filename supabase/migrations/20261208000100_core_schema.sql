-- Class Cover Exchange: core tables.
-- Studios post cover classes, approved substitute instructors apply, the studio
-- confirms one and pays through the platform, and the instructor is paid out
-- through Stripe Connect once the class has been taught.

create schema if not exists app;

create type public.account_type as enum ('studio', 'instructor', 'admin');
create type public.instructor_status as enum ('approved', 'suspended');
create type public.application_status as enum
  ('received', 'agreement_sent', 'agreement_signed', 'approved', 'rejected');
create type public.cover_status as enum ('open', 'matched', 'closed', 'cancelled');
create type public.cover_application_status as enum ('pending', 'accepted', 'declined', 'withdrawn');
create type public.booking_status as enum (
  'awaiting_payment',   -- instructor confirmed, studio checkout not completed yet
  'funds_held',         -- studio paid, funds sit on the platform balance
  'taught',             -- class confirmed as taught, payout waiting on the instructor's account
  'paid_out',           -- transfer to the instructor's connected account created
  'cancelled',          -- cancelled before payment
  'cancelled_refunded', -- cancelled 24 hours or more before the class, full refund
  'cancelled_late',     -- cancelled inside 24 hours, partial refund plus late cancellation fee
  'reversed'            -- disputed after payout, transfer reversed
);
create type public.ledger_kind as enum ('charge', 'refund', 'transfer', 'transfer_reversal', 'platform_fee');

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  account_type public.account_type not null,
  display_name text not null,
  email text not null,
  created_at timestamptz not null default now()
);

create table public.studios (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  neighbourhood text not null,
  city text not null,
  timezone text not null default 'America/Los_Angeles',
  created_at timestamptz not null default now()
);

create table public.studio_members (
  studio_id uuid not null references public.studios (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  member_role text not null default 'manager' check (member_role in ('owner', 'manager')),
  primary key (studio_id, user_id)
);
create index studio_members_user_idx on public.studio_members (user_id);

create table public.studio_billing (
  studio_id uuid primary key references public.studios (id) on delete cascade,
  billing_email text not null,
  stripe_customer_id text unique
);

create table public.instructor_applications (
  id uuid primary key default gen_random_uuid(),
  source text not null,
  source_submission_id text not null,
  full_name text not null,
  email text not null,
  city text not null,
  disciplines text[] not null,
  certifications text[] not null default '{}',
  years_teaching int not null default 0 check (years_teaching >= 0),
  bio text not null default '',
  status public.application_status not null default 'received',
  user_id uuid references auth.users (id),
  reviewed_by uuid references public.profiles (id),
  reviewed_at timestamptz,
  review_note text,
  received_at timestamptz not null default now(),
  unique (source, source_submission_id)
);

create table public.agreement_envelopes (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.instructor_applications (id) on delete cascade,
  provider text not null,
  envelope_id text not null unique,
  status text not null check (status in ('sent', 'completed', 'declined', 'voided')),
  sent_at timestamptz not null default now(),
  completed_at timestamptz
);
create index agreement_envelopes_application_idx on public.agreement_envelopes (application_id);

create table public.instructors (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.profiles (id) on delete cascade,
  application_id uuid references public.instructor_applications (id),
  slug text not null unique,
  display_name text not null,
  headline text not null default '',
  bio text not null default '',
  city text not null,
  disciplines text[] not null,
  certifications text[] not null default '{}',
  years_teaching int not null default 0,
  status public.instructor_status not null default 'approved',
  approved_at timestamptz not null default now()
);

create table public.instructor_payout_accounts (
  instructor_id uuid primary key references public.instructors (id) on delete cascade,
  stripe_account_id text not null unique,
  details_submitted boolean not null default false,
  transfers_active boolean not null default false,
  payouts_enabled boolean not null default false,
  requirements_due text[] not null default '{}',
  disabled_reason text,
  updated_at timestamptz not null default now()
);

create table public.covers (
  id uuid primary key default gen_random_uuid(),
  studio_id uuid not null references public.studios (id) on delete cascade,
  title text not null check (length(title) between 3 and 120),
  discipline text not null,
  starts_at timestamptz not null,
  duration_minutes int not null check (duration_minutes between 15 and 240),
  fee_cents int not null check (fee_cents between 1000 and 100000),
  currency text not null default 'usd',
  notes text not null default '',
  status public.cover_status not null default 'open',
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);
create index covers_studio_idx on public.covers (studio_id, starts_at);
create index covers_open_idx on public.covers (starts_at) where status = 'open';

create table public.cover_applications (
  id uuid primary key default gen_random_uuid(),
  cover_id uuid not null references public.covers (id) on delete cascade,
  instructor_id uuid not null references public.instructors (id) on delete cascade,
  message text not null default '',
  status public.cover_application_status not null default 'pending',
  created_at timestamptz not null default now(),
  unique (cover_id, instructor_id)
);
create index cover_applications_instructor_idx on public.cover_applications (instructor_id);

create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  cover_id uuid not null unique references public.covers (id) on delete cascade,
  studio_id uuid not null references public.studios (id),
  instructor_id uuid not null references public.instructors (id),
  status public.booking_status not null default 'awaiting_payment',
  fee_cents int not null check (fee_cents > 0),
  platform_fee_cents int not null check (platform_fee_cents >= 0),
  currency text not null default 'usd',
  transfer_group text not null unique,
  checkout_session_id text unique,
  payment_intent_id text unique,
  charge_id text unique,
  transfer_id text unique,
  payout_hold_reason text,
  matched_by text not null check (matched_by in ('studio', 'admin')),
  refunded_cents int not null default 0,
  instructor_paid_cents int not null default 0,
  reversed_cents int not null default 0,
  confirmed_at timestamptz not null default now(),
  paid_at timestamptz,
  taught_at timestamptz,
  paid_out_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz not null default now()
);
create index bookings_studio_idx on public.bookings (studio_id);
create index bookings_instructor_idx on public.bookings (instructor_id);

-- Every money movement, keyed by the Stripe object that moved it, so a retried
-- API call or a redelivered webhook can never record the same movement twice.
create table public.ledger_entries (
  id bigint generated always as identity primary key,
  booking_id uuid not null references public.bookings (id),
  studio_id uuid not null references public.studios (id),
  instructor_id uuid references public.instructors (id),
  kind public.ledger_kind not null,
  amount_cents int not null check (amount_cents > 0),
  currency text not null default 'usd',
  external_ref text not null unique,
  memo text not null default '',
  created_at timestamptz not null default now()
);
create index ledger_entries_booking_idx on public.ledger_entries (booking_id);
create index ledger_entries_instructor_idx on public.ledger_entries (instructor_id);

create table public.processed_events (
  provider text not null,
  event_id text not null,
  event_type text not null,
  processed_at timestamptz not null default now(),
  primary key (provider, event_id)
);

create table public.webhook_log (
  id bigint generated always as identity primary key,
  provider text not null,
  event_id text,
  event_type text,
  outcome text not null check (outcome in ('processed', 'duplicate', 'ignored', 'rejected', 'failed')),
  detail text not null default '',
  payload jsonb,
  received_at timestamptz not null default now()
);

create table public.email_outbox (
  id uuid primary key default gen_random_uuid(),
  to_address text not null,
  subject text not null,
  template text not null,
  body_text text not null,
  status text not null default 'queued' check (status in ('queued', 'sent', 'captured', 'failed')),
  provider_message_id text,
  error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
