-- Local stand-in for the parts of a hosted Supabase database that the migrations
-- in supabase/migrations depend on: the API roles, the auth schema, auth.users and
-- the auth.uid() / auth.jwt() helpers. Supabase ships all of these, so this file
-- is applied only to the embedded Postgres used for local runs and tests.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin noinherit bypassrls;
  end if;
end
$$;

grant anon, authenticated, service_role to current_user;

create schema if not exists auth;
grant usage on schema auth to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;

create table if not exists auth.users (
  id uuid primary key,
  email text not null unique,
  raw_app_meta_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
grant select, insert, update on auth.users to service_role;

-- Same definitions Supabase uses: claims come from the request.jwt.claims setting.
create or replace function auth.uid() returns uuid
language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$$;

create or replace function auth.role() returns text
language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role')
  )::text
$$;

create or replace function auth.jwt() returns jsonb
language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')
  )::jsonb
$$;

grant execute on function auth.uid(), auth.role(), auth.jwt() to anon, authenticated, service_role;

-- Objects created by the local payment simulator, keyed by idempotency key so a
-- retried request returns the object created the first time, as Stripe does.
create schema if not exists payments_sim;
create table if not exists payments_sim.objects (
  id text primary key,
  kind text not null,
  idempotency_key text not null unique,
  data jsonb not null,
  created_at timestamptz not null default now()
);
grant usage on schema payments_sim to service_role;
grant all on payments_sim.objects to service_role;
