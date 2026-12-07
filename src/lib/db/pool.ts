import { Pool } from "pg";

// One pool per process. Next.js dev reloads modules, so the pool lives on globalThis.
const globalForPool = globalThis as unknown as { __ccxPool?: Pool };

export function configurePool(connectionString: string): Pool {
  if (globalForPool.__ccxPool) void globalForPool.__ccxPool.end();
  globalForPool.__ccxPool = new Pool({ connectionString, max: 10, idleTimeoutMillis: 30_000 });
  return globalForPool.__ccxPool;
}

export function getPool(): Pool {
  if (!globalForPool.__ccxPool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    globalForPool.__ccxPool = new Pool({ connectionString: url, max: 10, idleTimeoutMillis: 30_000 });
  }
  return globalForPool.__ccxPool;
}

export async function closePool(): Promise<void> {
  const pool = globalForPool.__ccxPool;
  globalForPool.__ccxPool = undefined;
  if (pool) await pool.end();
}
