import pg from "pg";
import { inject } from "vitest";
import { loadViewer } from "@/lib/auth/load-viewer";
import { claimsFor, type Viewer } from "@/lib/auth/types";
import { configurePool } from "@/lib/db/pool";
import { seed } from "../../db/seed";

export function databaseUrl(): string {
  return inject("databaseUrl");
}

/** Superuser query, bypassing RLS, for arranging and inspecting test state. */
export async function sql<T extends pg.QueryResultRow = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const client = new pg.Client({ connectionString: databaseUrl() });
  await client.connect();
  try {
    return (await client.query<T>(text, params)).rows;
  } finally {
    await client.end();
  }
}

export async function resetDatabase(): Promise<void> {
  configurePool(databaseUrl());
  const client = new pg.Client({ connectionString: databaseUrl() });
  await client.connect();
  try {
    await client.query(
      `truncate auth.users, public.studios, public.instructor_applications, public.processed_events,
                public.webhook_log, public.email_outbox, payments_sim.objects restart identity cascade`,
    );
    await seed(client);
  } finally {
    await client.end();
  }
}

export async function viewer(email: string): Promise<Viewer> {
  const [user] = await sql<{ id: string; email: string }>("select id, email from auth.users where email = $1", [email]);
  if (!user) throw new Error(`No seeded user ${email}`);
  const loaded = await loadViewer(claimsFor(user));
  if (!loaded) throw new Error(`No profile for ${email}`);
  return loaded;
}

export async function bookingByTitle(title: string) {
  const [row] = await sql<{ id: string; status: string; charge_id: string | null; transfer_id: string | null; transfer_group: string; instructor_paid_cents: number; refunded_cents: number; payout_hold_reason: string | null }>(
    "select b.* from public.bookings b join public.covers c on c.id = b.cover_id where c.title = $1",
    [title],
  );
  if (!row) throw new Error(`No booking for ${title}`);
  return row;
}

export async function ledgerFor(bookingId: string) {
  return sql<{ kind: string; amount_cents: number; external_ref: string }>(
    "select kind, amount_cents, external_ref from public.ledger_entries where booking_id = $1 order by id",
    [bookingId],
  );
}
