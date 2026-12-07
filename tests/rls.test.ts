import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closePool } from "@/lib/db/pool";
import { asAnon, asUser } from "@/lib/db/session";
import { resetDatabase, sql, viewer } from "./helpers/db";

const rlsError = /row-level security|permission denied/;

describe("row-level security against real PostgreSQL", () => {
  beforeAll(resetDatabase);
  afterAll(closePool);

  it("limits a studio manager to their own studio's bookings and covers", async () => {
    const manager = await viewer("manager1@classcover.test");
    const [harbor] = await sql<{ id: string }>("select id from public.studios where slug = 'harbor-light-pilates'");
    const rows = await asUser(manager.claims, (db) =>
      db.query<{ studio_id: string }>("select distinct studio_id from public.bookings union select distinct studio_id from public.covers"),
    );
    expect(rows.map((r) => r.studio_id)).toEqual([harbor.id]);
    const [{ total }] = await sql<{ total: string }>("select count(*) as total from public.bookings");
    expect(Number(total)).toBe(12);
  });

  it("shows studios only charges and refunds, never payouts or platform fees", async () => {
    const manager = await viewer("manager1@classcover.test");
    const kinds = await asUser(manager.claims, (db) => db.query<{ kind: string }>("select distinct kind from public.ledger_entries order by kind"));
    expect(kinds.map((k) => k.kind)).toEqual(["charge", "refund"]);
  });

  it("shows instructors only their own payouts and earnings", async () => {
    const instructor = await viewer("instructor1@classcover.test");
    const result = await asUser(instructor.claims, async (db) => ({
      ledger: await db.query<{ kind: string; instructor_id: string }>("select kind, instructor_id from public.ledger_entries"),
      earnings: await db.query<{ instructor_id: string; net_cents: number }>("select instructor_id, net_cents from public.instructor_earnings"),
      bookings: await db.query<{ instructor_id: string }>("select instructor_id from public.bookings"),
    }));
    expect(new Set(result.ledger.map((l) => l.kind))).toEqual(new Set(["transfer", "transfer_reversal"]));
    expect(result.ledger.every((l) => l.instructor_id === instructor.instructorId)).toBe(true);
    expect(result.earnings).toHaveLength(1);
    expect(result.earnings[0].instructor_id).toBe(instructor.instructorId);
    // 6800 + 7225 paid out, 6375 reversed.
    expect(result.earnings[0].net_cents).toBe(6800 + 7225 + 6375 - 6375);
    expect(result.bookings.every((b) => b.instructor_id === instructor.instructorId)).toBe(true);
  });

  it("hides covers booked by other instructors", async () => {
    const instructor = await viewer("instructor1@classcover.test");
    const titles = await asUser(instructor.claims, (db) => db.query<{ title: string }>("select title from public.covers"));
    const names = titles.map((t) => t.title);
    expect(names).toContain("Rhythm Ride 45");
    expect(names).toContain("Tower Class");
    expect(names).not.toContain("Slow Flow 75");
  });

  it("does not let an instructor apply as someone else or to a closed cover", async () => {
    const instructor = await viewer("instructor1@classcover.test");
    const [other] = await sql<{ id: string }>("select id from public.instructors where slug = 'test-instructor-2'");
    const [open] = await sql<{ id: string }>("select id from public.covers where title = 'Rhythm Ride 45'");
    const [matched] = await sql<{ id: string }>("select id from public.covers where title = 'Tempo Ride'");
    await expect(
      asUser(instructor.claims, (db) => db.query("insert into public.cover_applications (cover_id, instructor_id) values ($1, $2)", [open.id, other.id])),
    ).rejects.toThrow(rlsError);
    await expect(
      asUser(instructor.claims, (db) => db.query("insert into public.cover_applications (cover_id, instructor_id) values ($1, $2)", [matched.id, instructor.instructorId])),
    ).rejects.toThrow(rlsError);
  });

  it("does not let a manager post covers for another studio or edit bookings", async () => {
    const manager = await viewer("manager1@classcover.test");
    const [juniper] = await sql<{ id: string }>("select id from public.studios where slug = 'juniper-flow-yoga'");
    await expect(
      asUser(manager.claims, (db) =>
        db.query(
          "insert into public.covers (studio_id, title, discipline, starts_at, duration_minutes, fee_cents) values ($1, 'Not ours', 'Barre', now() + interval '3 days', 45, 5000)",
          [juniper.id],
        ),
      ),
    ).rejects.toThrow(rlsError);
    await expect(asUser(manager.claims, (db) => db.query("update public.bookings set status = 'paid_out'"))).rejects.toThrow(rlsError);
  });

  it("keeps payout accounts private to their instructor", async () => {
    const instructor = await viewer("instructor4@classcover.test");
    const accounts = await asUser(instructor.claims, (db) => db.query<{ instructor_id: string }>("select instructor_id from public.instructor_payout_accounts"));
    expect(accounts).toEqual([{ instructor_id: instructor.instructorId }]);
  });

  it("gives anonymous visitors public profile columns only", async () => {
    const profiles = await asAnon((db) => db.query<{ slug: string }>("select slug, display_name, headline from public.instructors"));
    expect(profiles).toHaveLength(5);
    await expect(asAnon((db) => db.query("select user_id from public.instructors"))).rejects.toThrow(/permission denied/);
    await expect(asAnon((db) => db.query("select id from public.bookings"))).rejects.toThrow(/permission denied/);
  });

  it("lets admins see every booking and the platform fees", async () => {
    const admin = await viewer("admin@classcover.test");
    const counts = await asUser(admin.claims, (db) =>
      db.one<{ bookings: number; fees: number }>(
        "select (select count(*) from public.bookings)::int as bookings, (select count(*) from public.ledger_entries where kind = 'platform_fee')::int as fees",
      ),
    );
    expect(counts.bookings).toBe(12);
    expect(counts.fees).toBeGreaterThan(0);
  });
});
