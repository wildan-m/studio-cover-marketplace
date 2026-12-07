-- Per-instructor earnings, derived from the ledger. security_invoker makes the view
-- run under the caller's RLS, so an instructor sees only their own row.
create view public.instructor_earnings
with (security_invoker = true) as
select
  l.instructor_id,
  coalesce(sum(l.amount_cents) filter (where l.kind = 'transfer'), 0)::int as transferred_cents,
  coalesce(sum(l.amount_cents) filter (where l.kind = 'transfer_reversal'), 0)::int as reversed_cents,
  (coalesce(sum(l.amount_cents) filter (where l.kind = 'transfer'), 0)
   - coalesce(sum(l.amount_cents) filter (where l.kind = 'transfer_reversal'), 0))::int as net_cents,
  (count(*) filter (where l.kind = 'transfer'))::int as transfer_count,
  max(l.created_at) filter (where l.kind = 'transfer') as last_transfer_at
from public.ledger_entries l
where l.instructor_id is not null
group by l.instructor_id;

grant select on public.instructor_earnings to authenticated, service_role;
