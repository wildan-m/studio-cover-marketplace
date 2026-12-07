-- Row-level security is the access guarantee: the application connects as the
-- signed-in user (role authenticated, JWT claims in request.jwt.claims) for every
-- read and every user-initiated write, so a query bug cannot leak another
-- studio's bookings or another instructor's payouts.

grant usage on schema app to anon, authenticated, service_role;

-- Helpers run as their owner so policies can look across tables without
-- recursing into each other's policies.
create or replace function app.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.account_type = 'admin'
  );
$$;

create or replace function app.my_studio_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select m.studio_id from public.studio_members m where m.user_id = auth.uid();
$$;

create or replace function app.my_instructor_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select i.id from public.instructors i
  where i.user_id = auth.uid() and i.status = 'approved';
$$;

create or replace function app.cover_studio_id(p_cover_id uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select c.studio_id from public.covers c where c.id = p_cover_id;
$$;

create or replace function app.cover_is_open(p_cover_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.covers c
    where c.id = p_cover_id and c.status = 'open' and c.starts_at > now()
  );
$$;

-- True when the signed-in instructor applied to, or is booked on, the cover.
create or replace function app.instructor_linked_to_cover(p_cover_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.cover_applications a
    where a.cover_id = p_cover_id
      and a.instructor_id = (select app.my_instructor_id())
  ) or exists (
    select 1 from public.bookings b
    where b.cover_id = p_cover_id
      and b.instructor_id = (select app.my_instructor_id())
  );
$$;

-- Counts shown on the public instructor profile; nothing else about bookings is public.
create or replace function app.instructor_public_stats(p_instructor_id uuid)
returns table (classes_covered int, studios_served int)
language sql stable security definer set search_path = '' as $$
  select count(*)::int, count(distinct b.studio_id)::int
  from public.bookings b
  join public.instructors i on i.id = b.instructor_id and i.status = 'approved'
  where b.instructor_id = p_instructor_id and b.status = 'paid_out';
$$;

revoke all on all functions in schema app from public;
grant execute on all functions in schema app to anon, authenticated, service_role;

alter table public.profiles enable row level security;
alter table public.studios enable row level security;
alter table public.studio_members enable row level security;
alter table public.studio_billing enable row level security;
alter table public.instructor_applications enable row level security;
alter table public.agreement_envelopes enable row level security;
alter table public.instructors enable row level security;
alter table public.instructor_payout_accounts enable row level security;
alter table public.covers enable row level security;
alter table public.cover_applications enable row level security;
alter table public.bookings enable row level security;
alter table public.ledger_entries enable row level security;
alter table public.processed_events enable row level security;
alter table public.webhook_log enable row level security;
alter table public.email_outbox enable row level security;

-- Start from nothing, then grant exactly what each API role needs. Supabase grants
-- broad defaults to anon and authenticated, so the revoke matters there.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;

-- Public instructor profiles: approved instructors only, public columns only.
grant select (id, slug, display_name, headline, bio, city, disciplines, certifications,
              years_teaching, approved_at, status)
  on public.instructors to anon;
create policy instructors_public_read on public.instructors
  for select to anon using (status = 'approved');

grant select on public.profiles to authenticated;
create policy profiles_read on public.profiles
  for select to authenticated using (id = (select auth.uid()) or (select app.is_admin()));

grant select on public.studios to authenticated;
create policy studios_read on public.studios
  for select to authenticated using (true);

grant select on public.studio_members to authenticated;
create policy studio_members_read on public.studio_members
  for select to authenticated using (user_id = (select auth.uid()) or (select app.is_admin()));

grant select on public.studio_billing to authenticated;
create policy studio_billing_read on public.studio_billing
  for select to authenticated
  using (studio_id in (select app.my_studio_ids()) or (select app.is_admin()));

grant select on public.instructor_applications to authenticated;
create policy instructor_applications_read on public.instructor_applications
  for select to authenticated using (user_id = (select auth.uid()) or (select app.is_admin()));

grant select on public.agreement_envelopes to authenticated;
create policy agreement_envelopes_read on public.agreement_envelopes
  for select to authenticated using (
    (select app.is_admin()) or exists (
      select 1 from public.instructor_applications a
      where a.id = application_id and a.user_id = (select auth.uid())
    )
  );

grant select on public.instructors to authenticated;
create policy instructors_read on public.instructors
  for select to authenticated
  using (status = 'approved' or user_id = (select auth.uid()) or (select app.is_admin()));

grant select on public.instructor_payout_accounts to authenticated;
create policy payout_accounts_read on public.instructor_payout_accounts
  for select to authenticated
  using (instructor_id = (select app.my_instructor_id()) or (select app.is_admin()));

-- Covers: a studio manages its own; approved instructors see open covers and the
-- ones they applied to or are booked on; admins see everything.
grant select on public.covers to authenticated;
grant insert (studio_id, title, discipline, starts_at, duration_minutes, fee_cents, notes, created_by)
  on public.covers to authenticated;
grant update (title, discipline, starts_at, duration_minutes, fee_cents, notes, status)
  on public.covers to authenticated;
create policy covers_read on public.covers
  for select to authenticated using (
    studio_id in (select app.my_studio_ids())
    or (select app.is_admin())
    or ((select app.my_instructor_id()) is not null
        and (status = 'open' or app.instructor_linked_to_cover(id)))
  );
create policy covers_insert on public.covers
  for insert to authenticated
  with check (studio_id in (select app.my_studio_ids()) and status = 'open' and starts_at > now());
create policy covers_update on public.covers
  for update to authenticated
  using (studio_id in (select app.my_studio_ids()) and status = 'open')
  with check (studio_id in (select app.my_studio_ids()) and status in ('open', 'cancelled'));

grant select on public.cover_applications to authenticated;
grant insert (cover_id, instructor_id, message) on public.cover_applications to authenticated;
grant update (status) on public.cover_applications to authenticated;
create policy cover_applications_read on public.cover_applications
  for select to authenticated using (
    instructor_id = (select app.my_instructor_id())
    or app.cover_studio_id(cover_id) in (select app.my_studio_ids())
    or (select app.is_admin())
  );
create policy cover_applications_insert on public.cover_applications
  for insert to authenticated
  with check (
    instructor_id = (select app.my_instructor_id())
    and status = 'pending'
    and app.cover_is_open(cover_id)
  );
create policy cover_applications_withdraw on public.cover_applications
  for update to authenticated
  using (instructor_id = (select app.my_instructor_id()) and status = 'pending')
  with check (instructor_id = (select app.my_instructor_id()) and status = 'withdrawn');

-- Bookings and money: read-only for users. Every state change goes through the
-- booking service, which checks access under RLS first and then writes as service_role.
grant select on public.bookings to authenticated;
create policy bookings_read on public.bookings
  for select to authenticated using (
    studio_id in (select app.my_studio_ids())
    or instructor_id = (select app.my_instructor_id())
    or (select app.is_admin())
  );

grant select on public.ledger_entries to authenticated;
create policy ledger_read on public.ledger_entries
  for select to authenticated using (
    (select app.is_admin())
    or (studio_id in (select app.my_studio_ids()) and kind in ('charge', 'refund'))
    or (instructor_id = (select app.my_instructor_id()) and kind in ('transfer', 'transfer_reversal'))
  );

grant select on public.processed_events to authenticated;
create policy processed_events_read on public.processed_events
  for select to authenticated using ((select app.is_admin()));

grant select on public.webhook_log to authenticated;
create policy webhook_log_read on public.webhook_log
  for select to authenticated using ((select app.is_admin()));

grant select on public.email_outbox to authenticated;
create policy email_outbox_read on public.email_outbox
  for select to authenticated using ((select app.is_admin()));
