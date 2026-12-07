import type { PoolClient, QueryResultRow } from "pg";
import { getPool } from "./pool";

/**
 * Claims in the same shape Supabase Auth puts in its access tokens. They are
 * written to request.jwt.claims so auth.uid() and the RLS policies read them
 * exactly as they would behind Supabase's API.
 */
export interface UserClaims {
  sub: string;
  email: string;
  role: "authenticated";
  aud: string;
  app_metadata?: Record<string, unknown>;
}

export type DbRole = "anon" | "authenticated" | "service_role";

export class Db {
  constructor(private readonly client: PoolClient) {}

  async query<T extends QueryResultRow>(text: string, params: unknown[] = []): Promise<T[]> {
    const result = await this.client.query<T>(text, params);
    return result.rows;
  }

  async one<T extends QueryResultRow>(text: string, params: unknown[] = []): Promise<T> {
    const rows = await this.query<T>(text, params);
    if (rows.length !== 1) throw new Error(`Expected one row, got ${rows.length}`);
    return rows[0];
  }

  async maybeOne<T extends QueryResultRow>(text: string, params: unknown[] = []): Promise<T | null> {
    const rows = await this.query<T>(text, params);
    return rows[0] ?? null;
  }
}

async function inRole<T>(role: DbRole, claims: object, work: (db: Db) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("begin");
    // role comes from the DbRole union above, never from input.
    await client.query(`set local role ${role}`);
    await client.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
    const result = await work(new Db(client));
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** Runs as the signed-in user: every statement is filtered by RLS. */
export function asUser<T>(claims: UserClaims, work: (db: Db) => Promise<T>): Promise<T> {
  return inRole("authenticated", claims, work);
}

/** Runs as an anonymous visitor. */
export function asAnon<T>(work: (db: Db) => Promise<T>): Promise<T> {
  return inRole("anon", { role: "anon" }, work);
}

/**
 * Runs with service_role, which bypasses RLS. Only server-side code that has
 * already authorised the caller (or that handles signed webhooks) uses this.
 */
export function asService<T>(work: (db: Db) => Promise<T>): Promise<T> {
  return inRole("service_role", { role: "service_role" }, work);
}
